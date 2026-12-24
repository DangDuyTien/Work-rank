'use strict';

// Additive column for YouTube-style autoplay of suggested videos when the
// manual queue and active playlist are empty.
module.exports = {
  async up(q, S) {
    const sessions = await q.describeTable('private_media_sessions');
    if (!sessions.autoplay_enabled) {
      await q.addColumn('private_media_sessions', 'autoplay_enabled', {
        type: S.BOOLEAN,
        allowNull: false,
        defaultValue: false,
      });
    }
  },
  async down(q) {
    const sessions = await q.describeTable('private_media_sessions');
    if (sessions.autoplay_enabled) {
      await q.removeColumn('private_media_sessions', 'autoplay_enabled');
    }
  },
};
