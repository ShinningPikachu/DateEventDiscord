const { PermissionsBitField } = require('discord.js');
const Mission = require('../../database/models/mission.js');
const missionManager = require('../repository/missionManager.js');
const missionReviewService = require('./missionReviewService.js');
const missionBoardService = require('./missionBoardService.js');
const { awardMissionRewards } = require('./missionRewardService.js');

function canReview(member) {
  if (!member) return false;
  if (member.id === member.guild?.ownerId) {
    return true;
  }
  return member.permissions.has(PermissionsBitField.Flags.Administrator);
}

async function fetchSubmissionWithMission(submissionId) {
  if (!submissionId) {
    return { submission: null, mission: null };
  }
  const submission = await missionManager.getSubmissionById(submissionId);
  if (!submission) {
    return { submission: null, mission: null };
  }
  const mission = await Mission.findById(submission.mission);
  return { submission, mission };
}

async function handleApproval({ interaction, submissionId, slot }) {
  await interaction.deferReply({ ephemeral: true });
  let missionAccepted = false;
  if (!canReview(interaction.member)) {
    await interaction.editReply('You do not have permission to review mission submissions.');
    return;
  }
  if (!missionReviewService.APPROVAL_SLOTS.includes(slot)) {
    await interaction.editReply('Invalid approval slot.');
    return;
  }
  const { submission, mission } = await fetchSubmissionWithMission(submissionId);
  if (!submission || !mission) {
    await interaction.editReply('Mission submission not found or may have been removed.');
    return;
  }
  if (submission.status !== 'pending') {
    await interaction.editReply(`This submission is already ${submission.status}.`);
    return;
  }
  const existingSlot = submission.approvals.find(entry => entry.slot === slot);
  if (existingSlot) {
    await interaction.editReply(`Approval slot already used by <@${existingSlot.userId}>.`);
    return;
  }
  if (submission.approvals.some(entry => entry.userId === interaction.user.id)) {
    await interaction.editReply('You have already approved this submission.');
    return;
  }
  submission.approvals.push({ slot, userId: interaction.user.id });
  let response = `Recorded your approval for ${missionReviewService.getSlotFriendlyLabel(slot)}.`;
  let rewardNote = '';
  const approvalsRequired = missionReviewService.APPROVAL_SLOTS.length;
  if (submission.approvals.length >= approvalsRequired) {
    submission.status = 'accepted';
    const approvers = submission.approvals.map(entry => `<@${entry.userId}>`).join(' and ');
    submission.reason = `Approved by ${approvers}.`;
    submission.rejection = undefined;
    try {
      const rewardResult = await awardMissionRewards({
        guild: interaction.guild,
        mission,
        participants: submission.participants,
      });
      if (rewardResult.errors.length) {
        rewardNote = rewardResult.errors.join(' ');
        submission.reason = `${submission.reason} ${rewardNote}`.trim();
      }
    } catch (error) {
      console.error('Failed to award rewards after mission approval', error);
      rewardNote = 'An unexpected error occurred while delivering rewards.';
      submission.reason = `${submission.reason} ${rewardNote}`.trim();
    }
    try {
      const updatedMission = await missionManager.markMissionCompleted(mission._id);
      if (updatedMission) {
        mission.status = updatedMission.status;
        mission.completedAt = updatedMission.completedAt;
      }
    } catch (error) {
      console.error('Failed to mark mission completed after approval', error);
    }
    missionAccepted = true;
    if (rewardNote) {
      response += ` Submission accepted. ${rewardNote}`;
    } else {
      response += ' Submission accepted and rewards delivered.';
    }
  } else {
    response += ' Awaiting an additional approval.';
  }
  await submission.save();
  await updateReviewMessage(interaction.guild, mission, submission);
  if (missionAccepted && interaction.guild) {
    missionBoardService
      .syncMissionBoard(interaction.guild)
      .catch(error => console.warn('Failed to sync mission board after mission acceptance', error));
  }
  await interaction.editReply(response);
}

async function handleRejection({ interaction, submissionId, reason }) {
  await interaction.deferReply({ ephemeral: true });
  if (!canReview(interaction.member)) {
    await interaction.editReply('You do not have permission to review mission submissions.');
    return;
  }
  const trimmedReason = (reason ?? '').trim();
  if (!trimmedReason) {
    await interaction.editReply('Rejection message is required.');
    return;
  }
  const { submission, mission } = await fetchSubmissionWithMission(submissionId);
  if (!submission || !mission) {
    await interaction.editReply('Mission submission not found or may have been removed.');
    return;
  }
  if (submission.status !== 'pending') {
    await interaction.editReply(`This submission is already ${submission.status}.`);
    return;
  }
  submission.status = 'rejected';
  submission.reason = trimmedReason;
  submission.rejection = {
    rejectedBy: interaction.user.id,
    rejectedAt: new Date(),
    note: trimmedReason,
  };
  await submission.save();
  await updateReviewMessage(interaction.guild, mission, submission);
  await notifySubmitter(interaction, submission, trimmedReason);
  await interaction.editReply('Submission rejected and log updated.');
}

async function updateReviewMessage(guild, mission, submission) {
  if (!submission.reviewChannelId || !submission.reviewMessageId) {
    return;
  }
  try {
    const channel = await guild.channels.fetch(submission.reviewChannelId);
    if (!channel || typeof channel.isTextBased !== 'function' || !channel.isTextBased()) {
      return;
    }
    const message = await channel.messages.fetch(submission.reviewMessageId);
    const embed = missionReviewService.buildSubmissionEmbed({ mission, submission });
    const components = missionReviewService.buildActionRows(submission);
    await message.edit({ embeds: [embed], components });
  } catch (error) {
    console.error('Failed to update mission review message', error);
  }
}

async function notifySubmitter(interaction, submission, reason) {
  try {
    const member = await interaction.guild.members.fetch(submission.submittedBy);
    await member.send(
      `Your mission submission has been rejected by ${interaction.user.tag}. Reason: ${reason}`,
    );
  } catch (error) {
    console.warn('Unable to notify mission submitter about rejection', error);
  }
}

module.exports = {
  canReview,
  handleApproval,
  handleRejection,
  fetchSubmissionWithMission,
  updateReviewMessage,
};
