const userManager = require('../repository/userManager.js');
const productManager = require('../repository/productManager.js');
const bagBoardService = require('./bagBoardService.js');

async function awardMissionRewards({ guild, mission, participants }) {
  const errors = [];
  const rewardCoins = mission.rewardCoins || 0;
  const rewardItems = Array.isArray(mission.rewardItems) ? mission.rewardItems : [];

  if (rewardCoins <= 0 && rewardItems.length === 0) {
    return { errors };
  }

  for (const userId of participants) {
    try {
      await userManager.getOrCreateUser(userId);

      if (rewardCoins > 0) {
        await userManager.incrementUserCoins(userId, rewardCoins);
      }

      for (const item of rewardItems) {
        await productManager.addProductToUser(userId, {
          name: item.name,
          quantity: item.quantity,
        });
      }

      await bagBoardService
        .syncBagForUser(guild, userId)
        .catch(error => console.error('Bag sync failed after mission reward', error));
    } catch (error) {
      console.error('Failed to award mission rewards', error);
      errors.push(`Could not deliver rewards to <@${userId}>.`);
    }
  }

  return { errors };
}

module.exports = {
  awardMissionRewards,
};
