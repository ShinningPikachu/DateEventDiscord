const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const path = require('node:path');
const missionManager = require('../../repository/missionManager.js');
const Mission = require('../../../database/models/mission.js');
const missionReviewService = require('../../services/missionReviewService.js');
const missionBoardService = require('../../services/missionBoardService.js');
const missionValidationService = require('../../services/missionValidationService.js');
const { TEAM_ROLE_NAMES } = require('../../constants/mission.js');

const DOC_TYPES = Mission.allowedDocumentTypes ? Mission.allowedDocumentTypes() : ['image', 'pdf', 'txt'];
const MAX_AUTOCOMPLETE_CHOICES = 25;
const SUBMISSION_PARTICIPANT_OPTIONS = ['participant1', 'participant2', 'participant3', 'participant4', 'participant5'];
const SUBMISSION_DOCUMENT_OPTIONS = ['doc1', 'doc2', 'doc3', 'doc4', 'doc5'];

module.exports = {
  data: buildMissionCommand(),

  async autocomplete(interaction) {
    const focused = interaction.options.getFocused(true);
    if (!focused || focused.name !== 'title') {
      return;
    }
    const value = String(focused.value ?? '').toLowerCase();
    const missions = await missionManager.getActiveMissions();
    const choices = missions
      .filter(mission => !value || mission.title.toLowerCase().includes(value))
      .slice(0, MAX_AUTOCOMPLETE_CHOICES)
      .map(mission => ({ name: mission.title, value: mission.title }));
    await interaction.respond(choices);
  },

  async execute(interaction) {
    const sub = interaction.options.getSubcommand();

    if (sub === 'list') {
      return handleList(interaction);
    }

    if (sub === 'info') {
      return handleInfo(interaction);
    }

    if (sub === 'submit') {
      return handleSubmit(interaction);
    }
  },
};

function buildMissionCommand() {
  const builder = new SlashCommandBuilder().setName('mission').setDescription('Mission utilities for team members');

  builder.addSubcommand(sub =>
    sub
      .setName('list')
      .setDescription('Show all missions'),
  );

  builder.addSubcommand(sub =>
    sub
      .setName('info')
      .setDescription('Get details about one mission')
      .addStringOption(option =>
        option
          .setName('title')
          .setDescription('Mission title')
          .setRequired(true)
          .setAutocomplete(true),
      ),
  );

  builder.addSubcommand(sub => {
    sub
      .setName('submit')
      .setDescription('Submit mission evidence')
      .addStringOption(option =>
        option
          .setName('title')
          .setDescription('Mission title')
          .setRequired(true)
          .setAutocomplete(true),
      );

    SUBMISSION_PARTICIPANT_OPTIONS.forEach((name, index) => {
      sub.addUserOption(option => option.setName(name).setDescription(`Additional participant ${index + 1}`));
    });

    SUBMISSION_DOCUMENT_OPTIONS.forEach((name, index) => {
      sub.addAttachmentOption(option => option.setName(name).setDescription(`Required document #${index + 1}`));
    });

    return sub;
  });

  return builder;
}

async function handleList(interaction) {
  const channel = missionBoardService.findMissionChannel(interaction.guild);
  const missions = await missionManager.getActiveMissions();

  if (channel) {
    await missionBoardService.syncMissionBoard(interaction.guild);
    if (!missions.length) {
      return interaction.reply({ content: 'No active missions available right now.', ephemeral: true });
    }
    return interaction.reply({ content: `Active missions are posted in ${channel}.`, ephemeral: true });
  }

  if (!missions.length) {
    return interaction.reply({ content: 'No active missions available right now.', ephemeral: true });
  }

  const embed = new EmbedBuilder().setTitle('Active Missions').setColor(0x00ae86);
  missions.forEach(mission => {
    embed.addFields({
      name: mission.title,
      value: formatMissionSummary(mission),
    });
  });

  return interaction.reply({ embeds: [embed], ephemeral: true });
}


async function handleInfo(interaction) {
  const title = interaction.options.getString('title');
  const mission = await missionManager.getMissionByTitle(title);
  if (!mission) {
    return interaction.reply({ content: `Mission **${title}** not found.`, ephemeral: true });
  }

  if (missionValidationService.isMissionCompleted(mission)) {
    return interaction.reply({ content: `Mission **${mission.title}** has already been completed.`, ephemeral: true });
  }

  const docLabel = formatDocuments(mission);
  const embed = new EmbedBuilder()
    .setTitle(mission.title)
    .setDescription(mission.description)
    .setColor(0x00ae86)
    .addFields(
      { name: 'Participants required', value: `${mission.minParticipants}`, inline: true },
      { name: 'Same team', value: mission.requireSameTeam ? 'Yes' : 'No', inline: true },
      { name: 'Documents', value: docLabel, inline: false },
      { name: 'Rewards', value: formatRewards(mission), inline: false },
    );

  return interaction.reply({ embeds: [embed], ephemeral: true });
}

async function handleSubmit(interaction) {
  const guild = interaction.guild;
  if (!guild) {
    return interaction.reply({ content: 'This command can only be used in a server.', ephemeral: true });
  }

  const member = interaction.member;
  if (!isTeamMember(member)) {
    return interaction.reply({ content: 'Only Team 1-4 members can submit missions.', ephemeral: true });
  }

  const title = interaction.options.getString('title');
  const mission = await missionManager.getMissionByTitle(title);
  if (!mission) {
    return interaction.reply({ content: `Mission **${title}** not found.`, ephemeral: true });
  }

  if (missionValidationService.isMissionCompleted(mission)) {
    return interaction.reply({ content: `Mission **${mission.title}** has already been completed.`, ephemeral: true });
  }

  const participantIds = collectParticipantIds(interaction);

  const submissionErrors = [];
  const { teams, errors: participantErrors } = await missionValidationService.resolveParticipantTeams(
    guild,
    participantIds,
    TEAM_ROLE_NAMES,
  );
  submissionErrors.push(...participantErrors);

  const { unifiedTeam, errors: teamRequirementErrors } = missionValidationService.validateParticipantConstraints({
    mission,
    participants: participantIds,
    teams,
  });
  submissionErrors.push(...teamRequirementErrors);

  const documents = collectDocuments(interaction);
  submissionErrors.push(
    ...missionValidationService.validateDocuments({
      mission,
      documents,
      missingDocsMessage: 'This mission requires documents. Please attach them to the command.',
    }),
  );

  const baseReason = submissionErrors.join(' ');
  const status = submissionErrors.length ? 'rejected' : 'pending';

  const submission = await missionManager.recordSubmission({
    missionId: mission._id,
    participants: participantIds,
    team: unifiedTeam,
    documents,
    status,
    reason: baseReason || undefined,
    submittedBy: interaction.user.id,
    rewardCoins: mission.rewardCoins,
    rewardItems: mission.rewardItems,
  });

  let reviewMessage = null;
  try {
    reviewMessage = await missionReviewService.sendReviewRequest({ guild, mission, submission });
    if (reviewMessage) {
      await missionManager.updateSubmission(submission.id, {
        reviewChannelId: reviewMessage.channelId,
        reviewMessageId: reviewMessage.id,
      });
    }
  } catch (error) {
    console.error('Failed to send mission review message', error);
  }

  if (status === 'rejected') {
    const rejectionMessage = baseReason
      ? `Submission checked: **Rejected**. ${baseReason}`
      : 'Submission checked: **Rejected**.';
    return interaction.reply({ content: rejectionMessage, ephemeral: true });
  }

  let responseMessage = 'Submission received and pending admin review.';
  if (!reviewMessage) {
    responseMessage += ' (Review channel missing; please notify an admin.)';
  }

  return interaction.reply({ content: responseMessage, ephemeral: true });
}


function collectParticipantIds(interaction) {
  const ids = new Set([interaction.user.id]);

  SUBMISSION_PARTICIPANT_OPTIONS.forEach(optionName => {
    const user = interaction.options.getUser(optionName);
    if (user) {
      ids.add(user.id);
    }
  });

  return Array.from(ids);
}

function collectDocuments(interaction) {
  return SUBMISSION_DOCUMENT_OPTIONS.reduce((acc, optionName) => {
    const attachment = interaction.options.getAttachment(optionName);
    if (attachment) {
      acc.push({
        name: attachment.name,
        url: attachment.url,
        type: detectDocumentType(attachment),
      });
    }
    return acc;
  }, []);
}

function isTeamMember(member) {
  return member.roles.cache.some(role => TEAM_ROLE_NAMES.includes(role.name));
}

function detectDocumentType(attachment) {
  if (!attachment) return null;
  const contentType = String(attachment.contentType || '').toLowerCase();
  if (contentType.startsWith('image/')) return 'image';
  if (contentType === 'application/pdf') return 'pdf';
  if (contentType === 'text/plain') return 'txt';

  const ext = path.extname(attachment.name || '').toLowerCase();
  if (['.png', '.jpg', '.jpeg', '.gif', '.bmp', '.webp'].includes(ext)) return 'image';
  if (ext === '.pdf') return 'pdf';
  if (['.txt', '.md', '.log'].includes(ext)) return 'txt';
  return 'other';
}

function formatMissionSummary(mission) {
  const docLabel = formatDocuments(mission);
  return `Participants: ${mission.minParticipants}\nDocuments: ${docLabel}\nSame team: ${mission.requireSameTeam ? 'Yes' : 'No'}\nRewards: ${formatRewards(mission)}\n${mission.description}`;
}

function formatDocuments(mission) {
  return mission.requiredDocuments?.length ? mission.requiredDocuments.join(', ') : 'None';
}

function formatRewards(mission) {
  const parts = [];
  if (mission.rewardCoins && mission.rewardCoins > 0) {
    parts.push(`${mission.rewardCoins} coins each`);
  }
  if (mission.rewardItems?.length) {
    const items = mission.rewardItems.map(item => `${item.name} x${item.quantity}`).join(', ');
    parts.push(items);
  }
  return parts.length ? parts.join(' | ') : 'None';
}
