const {
  ActionRowBuilder,
  Events,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
} = require('discord.js');
const missionReviewService = require('../services/missionReviewService.js');
const missionReviewWorkflow = require('../services/missionReviewWorkflow.js');
const missionBoardInteractionService = require('../services/missionBoardInteractionService.js');

module.exports = {
  name: Events.InteractionCreate,
  async execute(interaction) {
    if (interaction.isAutocomplete && typeof interaction.isAutocomplete === 'function' ? interaction.isAutocomplete() : false) {
      const command = interaction.client.commands.get(interaction.commandName);
      if (!command) return;
      try {
        if (typeof command.autocomplete === 'function') {
          await command.autocomplete(interaction);
        }
      } catch (error) {
        console.error(error);
      }
      return;
    }

    if (interaction.isStringSelectMenu && typeof interaction.isStringSelectMenu === 'function' ? interaction.isStringSelectMenu() : false) {
      if (missionBoardInteractionService.isMissionBoardSelect(interaction.customId)) {
        await missionBoardInteractionService.handleMissionSelect(interaction);
        return;
      }
    }

    if (interaction.isButton && typeof interaction.isButton === 'function' ? interaction.isButton() : false) {
      const parsed = missionReviewService.parseReviewCustomId(interaction.customId);
      if (parsed) {
        if (parsed.type === 'approve') {
          await missionReviewWorkflow.handleApproval({
            interaction,
            submissionId: parsed.submissionId,
            slot: parsed.slot,
          });
          return;
        }
        if (parsed.type === 'reject') {
          await handleReviewRejectButton(interaction, parsed.submissionId);
          return;
        }
      }
    }

    if (interaction.isModalSubmit && typeof interaction.isModalSubmit === 'function' ? interaction.isModalSubmit() : false) {
      const missionModalId = missionBoardInteractionService.parseModalCustomId(interaction.customId);
      if (missionModalId) {
        await missionBoardInteractionService.handleSubmissionModal(interaction);
        return;
      }

      const parsed = missionReviewService.parseReviewCustomId(interaction.customId);
      if (parsed?.type === 'reject-modal') {
        const reason = interaction.fields.getTextInputValue(missionReviewService.REJECT_REASON_INPUT_ID) ?? '';
        await missionReviewWorkflow.handleRejection({
          interaction,
          submissionId: parsed.submissionId,
          reason,
        });
        return;
      }
    }

    if (!interaction.isChatInputCommand || !interaction.isChatInputCommand()) return;

    const command = interaction.client.commands.get(interaction.commandName);

    if (!command) {
      console.error(`No command matching ${interaction.commandName} was found.`);
      return;
    }

    try {
      await command.execute(interaction);
    } catch (error) {
      console.error(error);
      if (interaction.replied || interaction.deferred) {
        await interaction.followUp({ content: 'There was an error while executing this command!', ephemeral: true });
      } else {
        await interaction.reply({ content: 'There was an error while executing this command!', ephemeral: true });
      }
    }
  },
};

async function handleReviewRejectButton(interaction, submissionId) {
  if (!missionReviewWorkflow.canReview(interaction.member)) {
    await interaction.reply({ content: 'You do not have permission to review mission submissions.', ephemeral: true });
    return;
  }

  const { submission, mission } = await missionReviewWorkflow.fetchSubmissionWithMission(submissionId);
  if (!submission || !mission) {
    await interaction.reply({ content: 'Mission submission not found or may have been removed.', ephemeral: true });
    return;
  }

  if (submission.status !== 'pending') {
    await interaction.reply({ content: `This submission is already ${submission.status}.`, ephemeral: true });
    return;
  }

  const modal = new ModalBuilder()
    .setCustomId(missionReviewService.buildRejectModalId(submissionId))
    .setTitle(`Reject ${mission.title}`);

  const reasonInput = new TextInputBuilder()
    .setCustomId(missionReviewService.REJECT_REASON_INPUT_ID)
    .setLabel('Rejection reason')
    .setPlaceholder('Explain why this submission is being rejected')
    .setStyle(TextInputStyle.Paragraph)
    .setRequired(true)
    .setMaxLength(1000);

  modal.addComponents(new ActionRowBuilder().addComponents(reasonInput));

  await interaction.showModal(modal);
}
