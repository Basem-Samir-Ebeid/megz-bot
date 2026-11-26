const { Events } = require('discord.js');
module.exports = {
  name: Events.InteractionCreate,
  async execute(i) {
    try { await require('../commands/games2').dispatch(i); } catch (e) { console.error('[games2]', e); }
  },
};
