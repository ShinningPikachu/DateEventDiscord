const {
  ActionRowBuilder,
  ModalBuilder,
  StringSelectMenuBuilder,
  TextInputBuilder,
  TextInputStyle,
} = require('discord.js');
const path = require('node:path');
const Mission = require('../../database/models/mission.js');
const missionManager = require('../repository/missionManager.js');
const missionValidationService = require('./missionValidationService.js');
const missionReviewService = require('./missionReviewService.js');
const { TEAM_ROLE_NAMES } = require('../constants/mission.js');

const SELECT_MENU_CUSTOM_ID = 'mission-board:select';
const SUBMIT_MODAL_ID_PREFIX = 'mission-board:submit|';
const PARTICIPANT_INPUT_ID = 'mission-board:participants';
const DOCUMENT_INPUT_ID = 'mission-board:documents';
const MAX_ADDITIONAL_PARTICIPANTS = 5;
const MAX_DOCUMENTS = 5;

function buildMissionSelectionComponents(missions) {
  if (!missions.length) {
    return [];
  }

  const select = new StringSelectMenuBuilder()
    .setCustomId(SELECT_MENU_CUSTOM_ID)
    .setPlaceholder('Select a mission to submit');

  missions.slice(0, 25).forEach(mission => {
    select.addOptions({
      label: mission.title?.slice(0, 100) || 'Untitled mission',
      value: String(mission._id),
      description: buildOptionDescription(mission),
    });
  });

  return [new ActionRowBuilder().addComponents(select)];
}

function isMissionBoardSelect(customId) {
  return customId === SELECT_MENU_CUSTOM_ID;
}

function parseModalCustomId(customId) {
  if (!customId?.startsWith(SUBMIT_MODAL_ID_PREFIX)) {
    return null;
  }
  return customId.slice(SUBMIT_MODAL_ID_PREFIX.length);
}

async function handleMissionSelect(interaction) {
  const missionId = interaction.values?.[0];
  if (!missionId) {
    await interaction.reply({ content: 'Select a mission before continuing.', ephemeral: true });
    return;
  }

  const mission = await Mission.findById(missionId);
  if (!mission) {
    await interaction.reply({ content: 'That mission is no longer available.', ephemeral: true });
    return;
  }

  if (missionValidationService.isMissionCompleted(mission)) {
    await interaction.reply({ content: 'This mission has already been completed.', ephemeral: true });
    return;
  }

  if (!isTeamMember(interaction.member)) {
    await interaction.reply({ content: 'Only Team 1-4 members can submit missions.', ephemeral: true });
    return;
  }

  const modal = buildSubmissionModal(mission);
  await interaction.showModal(modal);
}

async function handleSubmissionModal(interaction) {
  const missionId = parseModalCustomId(interaction.customId);
  if (!missionId) {
    return;
  }

  const guild = interaction.guild;
  if (!guild) {
    await interaction.reply({ content: 'Mission submissions must be completed in a server.', ephemeral: true });
    return;
  }

  const mission = await Mission.findById(missionId);
  if (!mission) {
    await interaction.reply({ content: 'That mission is no longer available.', ephemeral: true });
    return;
  }

  if (missionValidationService.isMissionCompleted(mission)) {
    await interaction.reply({ content: `Mission **${mission.title}** has already been completed.`, ephemeral: true });
    return;
  }

  if (!isTeamMember(interaction.member)) {
    await interaction.reply({ content: 'Only Team 1-4 members can submit missions.', ephemeral: true });
    return;
  }

  const participantInput = interaction.fields.getTextInputValue(PARTICIPANT_INPUT_ID) || '';
  const documentInput = interaction.fields.getTextInputValue(DOCUMENT_INPUT_ID) || '';

  const participantResult = parseParticipantInput(participantInput, interaction.user.id);
  const documentResult = parseDocumentInput(documentInput);

  const submissionErrors = [...participantResult.errors, ...documentResult.errors];

  const { teams, errors: participantErrors } = await missionValidationService.resolveParticipantTeams(
    guild,
    participantResult.participantIds,
    TEAM_ROLE_NAMES,
  );
  submissionErrors.push(...participantErrors);

  const { unifiedTeam, errors: teamRequirementErrors } = missionValidationService.validateParticipantConstraints({
    mission,
    participants: participantResult.participantIds,
    teams,
  });
  submissionErrors.push(...teamRequirementErrors);

  submissionErrors.push(
    ...missionValidationService.validateDocuments({
      mission,
      documents: documentResult.documents,
      missingDocsMessage: 'This mission requires documents. Please include links to them.',
    }),
  );

  const status = submissionErrors.length ? 'rejected' : 'pending';
  const baseReason = submissionErrors.join(' ');

  const submission = await missionManager.recordSubmission({
    missionId: mission._id,
    participants: participantResult.participantIds,
    team: unifiedTeam,
    documents: documentResult.documents,
    status,
    reason: baseReason || undefined,
    submittedBy: interaction.user.id,
    rewardCoins: mission.rewardCoins,
    rewardItems: mission.rewardItems,
  });

  if (status === 'rejected') {
    const message = baseReason
      ? `Submission checked: **Rejected**. ${baseReason}`
      : 'Submission checked: **Rejected**.';
    await interaction.reply({ content: message, ephemeral: true });
    return;
  }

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

  let responseMessage = 'Submission received and pending admin review.';
  if (!reviewMessage) {
    responseMessage += ' (Review channel missing; please notify an admin.)';
  }

  await interaction.reply({ content: responseMessage, ephemeral: true });
}

function buildSubmissionModal(mission) {
  const modal = new ModalBuilder()
    .setCustomId(`${SUBMIT_MODAL_ID_PREFIX}${mission._id}`)
    .setTitle(`Submit ${truncateTitle(mission.title)}`);

  const participantsInput = new TextInputBuilder()
    .setCustomId(PARTICIPANT_INPUT_ID)
    .setLabel('Additional participants (optional)')
    .setPlaceholder('Mention teammates or paste their IDs (max 5)')
    .setStyle(TextInputStyle.Paragraph)
    .setRequired(false)
    .setMaxLength(400);

  const documentsInput = new TextInputBuilder()
    .setCustomId(DOCUMENT_INPUT_ID)
    .setLabel('Document links (optional)')
    .setPlaceholder('Paste up to 5 URLs (one per line)')
    .setStyle(TextInputStyle.Paragraph)
    .setRequired(false)
    .setMaxLength(1000);

  modal.addComponents(
    new ActionRowBuilder().addComponents(participantsInput),
    new ActionRowBuilder().addComponents(documentsInput),
  );

  return modal;
}

function parseParticipantInput(raw, initialUserId) {
  const ids = new Set([initialUserId]);
  const errors = [];
  if (!raw.trim()) {
    return { participantIds: Array.from(ids), errors };
  }

  const mentionRegex = /<@!?([0-9]{17,})>/g;
  let match;
  while ((match = mentionRegex.exec(raw)) !== null) {
    ids.add(match[1]);
  }

  raw
    .split(/[\s,]+/)
    .map(entry => entry.trim())
    .filter(entry => entry && !entry.startsWith('<@'))
    .forEach(entry => {
      if (/^[0-9]{17,}$/.test(entry)) {
        ids.add(entry);
      }
    });

  const participantIds = Array.from(ids);
  if (participantIds.length - 1 > MAX_ADDITIONAL_PARTICIPANTS) {
    errors.push(`You can only add up to ${MAX_ADDITIONAL_PARTICIPANTS} additional participants.`);
    participantIds.splice(1 + MAX_ADDITIONAL_PARTICIPANTS);
  }

  return { participantIds, errors };
}

function parseDocumentInput(raw) {
  const documents = [];
  const errors = [];
  if (!raw.trim()) {
    return { documents, errors };
  }

  const entries = raw
    .split(/\n|,/)
    .map(entry => entry.trim())
    .filter(Boolean);

  if (entries.length > MAX_DOCUMENTS) {
    errors.push(`You can only provide up to ${MAX_DOCUMENTS} document links.`);
  }

  entries.slice(0, MAX_DOCUMENTS).forEach((entry, index) => {
    if (!/^https?:\/\//i.test(entry)) {
      errors.push(`Document link ${index + 1} must be a valid URL.`);
      return;
    }

    documents.push({
      name: deriveDocumentName(entry, index),
      url: entry,
      type: detectDocumentType(entry),
    });
  });

  return { documents, errors };
}

function isTeamMember(member) {
  return member?.roles?.cache?.some(role => TEAM_ROLE_NAMES.includes(role.name));
}

function detectDocumentType(entry) {
  const lower = String(entry || '').toLowerCase();
  if (lower.startsWith('http')) {
    try {
      const url = new URL(entry);
      const ext = path.extname(url.pathname || '').toLowerCase();
      if (['.png', '.jpg', '.jpeg', '.gif', '.bmp', '.webp'].includes(ext)) return 'image';
      if (ext === '.pdf') return 'pdf';
      if (['.txt', '.md', '.log'].includes(ext)) return 'txt';
    } catch (error) {
      // ignore invalid URLs
    }
  }
  return 'other';
}

function deriveDocumentName(url, index) {
  try {
    const parsed = new URL(url);
    const lastSegment = parsed.pathname?.split('/').filter(Boolean).pop();
    if (lastSegment) {
      return decodeURIComponent(lastSegment);
    }
  } catch (error) {
    // ignore parse errors; fall back to default label
  }
  return `Document ${index + 1}`;
}

function formatDocuments(mission) {
  return mission.requiredDocuments?.length ? mission.requiredDocuments.join(', ') : 'None';
}

function formatRewards(mission) {
  const parts = [];
  if (mission.rewardCoins && mission.rewardCoins > 0) {
    parts.push(`${mission.rewardCoins} coins`);
  }
  if (mission.rewardItems?.length) {
    const items = mission.rewardItems.map(item => `${item.name} x${item.quantity}`).join(', ');
    parts.push(items);
  }
  return parts.length ? parts.join(' | ') : 'None';
}

function buildOptionDescription(mission) {
  const parts = [`Min ${mission.minParticipants}`];
  const docs = formatDocuments(mission);
  if (docs && docs !== 'None') {
    parts.push(`Docs ${docs}`);
  }
  const rewards = formatRewards(mission);
  if (rewards && rewards !== 'None') {
    parts.push(rewards);
  }
  return parts.join(' | ').slice(0, 100);
}

function truncateTitle(title) {
  if (!title) {
    return 'Submit Mission';
  }
  return title.length <= 45 ? title : `${title.slice(0, 42)}...`;
}

module.exports = {
  SELECT_MENU_CUSTOM_ID,
  buildMissionSelectionComponents,
  isMissionBoardSelect,
  parseModalCustomId,
  handleMissionSelect,
  handleSubmissionModal,
  PARTICIPANT_INPUT_ID,
  DOCUMENT_INPUT_ID,
};
