const { Events } = require('discord.js');
const missionBoardService = require('../services/missionBoardService.js');

module.exports = {
    name: Events.ClientReady,
    once: true,
    async execute(client) {
        console.log(`Ready! Logged in as ${client.user.tag}`);

        // Cache invites for all guilds
        client.cachedInvites = new Map();
        for (const [guildId, guild] of client.guilds.cache) {
            const invites = await guild.invites.fetch();
            client.cachedInvites.set(guildId, invites);
            try {
                await missionBoardService.syncMissionBoard(guild);
            } catch (error) {
                console.warn('Mission board sync failed during ready event', error);
            }
        }
    },
};