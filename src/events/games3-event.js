const { Events } = require('discord.js');
module.exports = {
  name: Events.InteractionCreate,
  async execute(i) {
    try { await require('../commands/games3').dispatch(i); } catch (e) { console.error('[games3]', e); }
  },
};
