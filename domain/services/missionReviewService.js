const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');

const REVIEW_PREFIX = 'mission-review';
const APPROVAL_SLOTS = ['slot1', 'slot2'];
const APPROVAL_SLOT_LABELS = {
  slot1: 'Approve (1/2)',
  slot2: 'Approve (2/2)',
};
const REJECT_REASON_INPUT_ID = 'mission-review:reject-reason';
const LOG_CHANNEL_NAMES = ['mission-log', 'log'];

function buildApproveCustomId(submissionId, slot) {
  return `${REVIEW_PREFIX}|approve|${slot}|${submissionId}`;
}

function buildRejectCustomId(submissionId) {
  return `${REVIEW_PREFIX}|reject|${submissionId}`;
}

function buildRejectModalId(submissionId) {
  return `${REVIEW_PREFIX}|reject-modal|${submissionId}`;
}

function parseReviewCustomId(customId) {
  if (typeof customId !== 'string' || !customId.startsWith(`${REVIEW_PREFIX}|`)) {
    return null;
  }
  const parts = customId.split('|');
  if (parts.length < 3) {
    return null;
  }
  const [, action, detail, submissionId] = parts;
  if (action === 'approve') {
    return { type: 'approve', slot: detail, submissionId };
  }
  if (action === 'reject') {
    return { type: 'reject', submissionId: detail ?? submissionId };
  }
  if (action === 'reject-modal') {
    return { type: 'reject-modal', submissionId: detail ?? submissionId };
  }
  return null;
}

function getReviewChannel(guild) {
  if (!guild) return null;
  return (
    guild.channels.cache.find(channel => {
      if (!channel?.name || !channel.isTextBased()) return false;
      const lower = channel.name.toLowerCase();
      return LOG_CHANNEL_NAMES.some(name => lower === name);
    }) ?? null
  );
}

function buildSubmissionEmbed({ mission, submission }) {
  const embed = new EmbedBuilder()
    .setTitle(`Mission Review - ${mission.title}`)
    .setColor(getStatusColor(submission.status))
    .setTimestamp(submission.submittedAt ?? Date.now());

  const participantsList = submission.participants?.length
    ? submission.participants.map(id => `<@${id}>`).join(', ')
    : 'Unknown';

  embed.addFields(
    { name: 'Submitted by', value: `<@${submission.submittedBy}>`, inline: true },
    { name: 'Team', value: submission.team || 'Mixed', inline: true },
    { name: 'Participants', value: participantsList, inline: false },
    { name: 'Documents', value: formatDocumentList(submission.documents), inline: false },
    { name: 'Rewards', value: formatRewards(mission), inline: false },
    { name: 'Status', value: formatStatusLabel(submission), inline: true },
    { name: 'Approvals', value: formatApprovalLabel(submission), inline: true },
  );

  if (submission.reason) {
    embed.addFields({ name: 'Notes', value: submission.reason });
  }

  if (submission.rejection?.note) {
    embed.addFields({ name: 'Rejection', value: submission.rejection.note });
  }

  return embed;
}

function buildActionRows(submission) {
  if (submission.status !== 'pending') {
    return buildResolvedActionRows(submission);
  }
  return buildPendingActionRows(submission);
}

function buildPendingActionRows(submission) {
  const row = new ActionRowBuilder();
  for (const slot of APPROVAL_SLOTS) {
    const approval = submission.approvals?.find(entry => entry.slot === slot);
    const button = new ButtonBuilder()
      .setCustomId(buildApproveCustomId(submission.id, slot))
      .setStyle(approval ? ButtonStyle.Secondary : ButtonStyle.Success)
      .setLabel(approval ? 'Approved' : APPROVAL_SLOT_LABELS[slot])
      .setDisabled(Boolean(approval));
    row.addComponents(button);
  }

  const rejectButton = new ButtonBuilder()
    .setCustomId(buildRejectCustomId(submission.id))
    .setLabel('Reject')
    .setStyle(ButtonStyle.Danger);

  row.addComponents(rejectButton);

  return [row];
}

function buildResolvedActionRows(submission) {
  const pendingRows = buildPendingActionRows(submission);
  return pendingRows.map(row => {
    const disabledRow = new ActionRowBuilder();
    row.components.forEach(component => {
      disabledRow.addComponents(ButtonBuilder.from(component).setDisabled(true));
    });
    return disabledRow;
  });
}

function formatStatusLabel(submission) {
  if (submission.status === 'accepted') {
    return 'Accepted';
  }
  if (submission.status === 'rejected') {
    return 'Rejected';
  }
  const approvals = submission.approvals?.length ?? 0;
  return `Pending (${approvals}/2 approvals)`;
}

function formatApprovalLabel(submission) {
  const approvals = submission.approvals ?? [];
  if (!approvals.length) {
    return submission.status === 'pending' ? 'Waiting for two approvals' : 'None recorded';
  }
  return approvals
    .map(entry => `- ${getSlotFriendlyLabel(entry.slot)}: <@${entry.userId}>`)
    .join('\n');
}

function formatDocumentList(documents = []) {
  if (!documents.length) {
    return 'None';
  }
  return documents
    .map(doc => {
      const label = doc.type ? doc.type.toUpperCase() : 'UNKNOWN';
      const name = doc.name ?? 'Attachment';
      const url = doc.url ?? 'Unavailable';
      return url === 'Unavailable' ? `${label} - ${name}` : `[${name}](${url}) - ${label}`;
    })
    .join('\n');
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

function getStatusColor(status) {
  if (status === 'accepted') return 0x00ae86;
  if (status === 'rejected') return 0xff4d4f;
  return 0xffc107;
}

function getSlotFriendlyLabel(slot) {
  if (slot === 'slot1') return 'Approval 1';
  if (slot === 'slot2') return 'Approval 2';
  return 'Approval';
}

async function sendReviewRequest({ guild, mission, submission }) {
  const channel = getReviewChannel(guild);
  if (!channel) {
    console.warn('Mission review channel not found in guild:', guild?.id);
    return null;
  }

  const embed = buildSubmissionEmbed({ mission, submission });
  const components = buildActionRows(submission);

  return channel.send({ embeds: [embed], components });
}

module.exports = {
  APPROVAL_SLOTS,
  APPROVAL_SLOT_LABELS,
  LOG_CHANNEL_NAMES,
  REVIEW_PREFIX,
  REJECT_REASON_INPUT_ID,
  buildApproveCustomId,
  buildRejectCustomId,
  buildRejectModalId,
  buildSubmissionEmbed,
  buildActionRows,
  buildPendingActionRows,
  buildResolvedActionRows,
  parseReviewCustomId,
  sendReviewRequest,
  formatRewards,
  formatDocumentList,
  formatApprovalLabel,
  formatStatusLabel,
  getReviewChannel,
  getSlotFriendlyLabel,
};
