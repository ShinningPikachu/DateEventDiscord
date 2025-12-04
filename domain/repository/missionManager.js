const Mission = require('../../database/models/mission.js');
const MissionSubmission = require('../../database/models/missionSubmission.js');

const STATUS_ACTIVE = 'active';
const STATUS_COMPLETED = 'completed';
const ACTIVE_STATUS_QUERY = {
  $or: [{ status: { $exists: false } }, { status: STATUS_ACTIVE }],
};

async function createMission({
  title,
  description,
  minParticipants,
  requiredDocuments,
  requireSameTeam,
  rewardCoins,
  rewardItems,
  createdBy,
}) {
  const mission = new Mission({
    title,
    description,
    minParticipants,
    requiredDocuments,
    requireSameTeam,
    rewardCoins,
    rewardItems,
    createdBy,
    status: STATUS_ACTIVE,
    completedAt: null,
  });
  return mission.save();
}

async function deleteMission(title) {
  const mission = await Mission.findOneAndDelete({ title });
  if (mission) {
    await MissionSubmission.deleteMany({ mission: mission._id });
  }
  return mission;
}

async function getAllMissions() {
  return Mission.find({}).sort({ createdAt: -1 });
}

async function getActiveMissions() {
  return Mission.find(ACTIVE_STATUS_QUERY).sort({ createdAt: 1 });
}

async function getMissionByTitle(title) {
  return Mission.findOne({ title });
}

async function recordSubmission({
  missionId,
  participants,
  team,
  documents,
  status = 'pending',
  reason,
  submittedBy,
  rewardCoins,
  rewardItems,
  approvals = [],
  reviewChannelId,
  reviewMessageId,
  rejection,
}) {
  const payload = {
    mission: missionId,
    participants,
    team,
    documents,
    rewardCoins: rewardCoins ?? 0,
    rewardItems: rewardItems ?? [],
    status,
    reason,
    submittedBy,
    approvals,
    reviewChannelId,
    reviewMessageId,
    rejection,
  };

  return MissionSubmission.create(payload);
}

async function getSubmissionById(submissionId) {
  return MissionSubmission.findById(submissionId);
}

async function updateSubmission(submissionId, update) {
  return MissionSubmission.findByIdAndUpdate(submissionId, update, { new: true });
}

async function markMissionCompleted(missionId) {
  if (!missionId) {
    return null;
  }

  const update = {
    status: STATUS_COMPLETED,
    completedAt: new Date(),
  };

  return Mission.findOneAndUpdate(
    { _id: missionId, status: { $ne: STATUS_COMPLETED } },
    update,
    { new: true },
  );
}

module.exports = {
  createMission,
  deleteMission,
  getAllMissions,
  getActiveMissions,
  getMissionByTitle,
  recordSubmission,
  getSubmissionById,
  updateSubmission,
  markMissionCompleted,
  STATUS_ACTIVE,
  STATUS_COMPLETED,
  ACTIVE_STATUS_QUERY,
};
