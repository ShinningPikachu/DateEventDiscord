const { EmbedBuilder } = require('discord.js');
const missionManager = require('../repository/missionManager.js');
const missionBoardManager = require('../repository/missionBoardManager.js');
const missionBoardInteractionService = require('./missionBoardInteractionService.js');

const MISSION_CHANNEL_NAMES = ['mission', 'missions', 'mission-board'];
const TABLE_HEADERS = ['Mission', 'Participants', 'Docs', 'Rewards'];
const MIN_COLUMN_WIDTHS = [12, 11, 10, 12];
const MAX_COLUMN_WIDTHS = [32, 13, 24, 28];
const EMBED_COLOR = 0x5865f2;

function findMissionChannel(guild) {
  if (!guild) {
    return null;
  }

  return (
    guild.channels.cache.find(channel => {
      if (!channel?.name || typeof channel.isTextBased !== 'function' || !channel.isTextBased()) {
        return false;
      }
      const lower = channel.name.toLowerCase();
      return MISSION_CHANNEL_NAMES.includes(lower);
    }) ?? null
  );
}

async function syncMissionBoard(guild) {
  if (!guild) {
    return false;
  }

  const channel = findMissionChannel(guild);
  if (!channel) {
    return false;
  }

  const missions = await missionManager.getActiveMissions();
  const embed = buildMissionEmbed(missions);
  const components = missionBoardInteractionService.buildMissionSelectionComponents(missions);

  const boardInfo = missionBoardManager.getBoard();

  if (boardInfo?.channelId === channel.id) {
    try {
      const message = await channel.messages.fetch(boardInfo.messageId);
      await message.edit({ embeds: [embed], components });
      missionBoardManager.setBoard(channel.id, message.id);
      return true;
    } catch (error) {
      console.warn('Failed to edit mission board message, sending a new one instead.', error);
    }
  }

  const message = await channel.send({ embeds: [embed], components });
  missionBoardManager.setBoard(channel.id, message.id);
  return true;
}

function buildMissionEmbed(missions) {
  const embed = new EmbedBuilder().setTitle('Active Missions').setColor(EMBED_COLOR).setTimestamp();

  if (!missions.length) {
    embed.setDescription('_No active missions available._');
    return embed;
  }

  const table = formatMissionTable(missions);
  embed.setDescription(table);
  embed.setFooter({ text: 'Completed missions disappear automatically once accepted. Use the menu below to start a submission.' });
  return embed;
}

function formatMissionTable(missions) {
  const rows = missions.map(mission => [
    mission.title || 'Untitled',
    String(mission.minParticipants ?? 1),
    formatDocuments(mission),
    formatRewards(mission),
  ]);

  const columnWidths = TABLE_HEADERS.map((header, columnIndex) => {
    const values = [header, ...rows.map(row => row[columnIndex] ?? '')];
    const maxLength = values.reduce((acc, value) => Math.max(acc, String(value).length), 0);
    return Math.min(
      MAX_COLUMN_WIDTHS[columnIndex],
      Math.max(MIN_COLUMN_WIDTHS[columnIndex], maxLength),
    );
  });

  const headerLine = renderRow(TABLE_HEADERS, columnWidths);
  const separatorLine = columnWidths.map(width => '-'.repeat(width)).join(' ');
  const rowLines = rows.map(row => renderRow(row, columnWidths));

  return ['```', headerLine, separatorLine, ...rowLines, '```'].join('\n');
}

function renderRow(values, columnWidths) {
  return values
    .map((value, index) => padValue(truncate(String(value ?? ''), columnWidths[index]), columnWidths[index]))
    .join(' ');
}

function padValue(value, width) {
  return value.padEnd(width, ' ');
}

function truncate(value, maxLength) {
  if (value.length <= maxLength) {
    return value;
  }
  if (maxLength <= 3) {
    return value.slice(0, maxLength);
  }
  return `${value.slice(0, maxLength - 3)}...`;
}

function formatDocuments(mission) {
  const docs = Array.isArray(mission.requiredDocuments) ? mission.requiredDocuments : [];
  if (!docs.length) {
    return 'None';
  }
  return docs.join(', ');
}

function formatRewards(mission) {
  const parts = [];
  if (mission.rewardCoins && mission.rewardCoins > 0) {
    parts.push(`${mission.rewardCoins} coins`);
  }
  if (Array.isArray(mission.rewardItems) && mission.rewardItems.length) {
    const items = mission.rewardItems.map(item => {
      const name = item?.name ?? 'Item';
      const quantity = Number.isFinite(item?.quantity) ? item.quantity : '?';
      return `${name} x${quantity}`;
    });
    parts.push(items.join(', '));
  }
  return parts.length ? parts.join(' | ') : 'None';
}

module.exports = {
  findMissionChannel,
  syncMissionBoard,
};
