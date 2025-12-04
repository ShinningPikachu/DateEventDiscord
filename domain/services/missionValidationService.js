const missionManager = require('../repository/missionManager.js');

async function resolveParticipantTeams(guild, participantIds, teamRoleNames) {
  const teams = new Map();
  const errors = [];

  for (const userId of participantIds) {
    try {
      const guildMember = await guild.members.fetch(userId);
      const role = guildMember?.roles?.cache?.find(r => teamRoleNames.includes(r.name));
      if (!role) {
        errors.push(`<@${userId}> is not part of Team 1-4.`);
      } else {
        teams.set(userId, role.name);
      }
    } catch (error) {
      errors.push(`Unable to find member <@${userId}> in this guild.`);
    }
  }

  return { teams, errors };
}

function validateParticipantConstraints({ mission, participants, teams }) {
  const errors = [];
  let unifiedTeam = null;

  if (participants.length < mission.minParticipants) {
    errors.push(`This mission needs at least ${mission.minParticipants} participants.`);
  }

  if (mission.requireSameTeam && participants.length) {
    const teamNames = participants.map(id => teams.get(id));
    if (teamNames.some(name => !name)) {
      errors.push('All participants must belong to a team.');
    } else {
      const firstTeam = teamNames[0];
      if (!teamNames.every(name => name === firstTeam)) {
        errors.push('All participants must belong to the same team.');
      } else {
        unifiedTeam = firstTeam;
      }
    }
  }

  return { errors, unifiedTeam };
}

function validateDocuments({ mission, documents, missingDocsMessage }) {
  const errors = [];
  const requiredDocuments = Array.isArray(mission.requiredDocuments) ? [...mission.requiredDocuments] : [];

  if (requiredDocuments.length && !documents.length) {
    errors.push(missingDocsMessage || 'This mission requires documents.');
  }

  const remaining = [...documents];
  for (const required of requiredDocuments) {
    const index = remaining.findIndex(doc => doc.type === required);
    if (index === -1) {
      errors.push(`Missing required document of type **${required}**.`);
    } else {
      remaining.splice(index, 1);
    }
  }

  return errors;
}

function isMissionCompleted(mission) {
  if (!mission) {
    return false;
  }
  if (mission.status && mission.status === missionManager.STATUS_COMPLETED) {
    return true;
  }
  if (mission.completedAt) {
    return true;
  }
  return false;
}

module.exports = {
  resolveParticipantTeams,
  validateParticipantConstraints,
  validateDocuments,
  isMissionCompleted,
};
