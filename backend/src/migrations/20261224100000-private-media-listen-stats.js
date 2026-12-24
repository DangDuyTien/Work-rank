'use strict';

/** Listening duration ledger + daily streak summary tables (isolated Private Media). */
module.exports = {
  async up(q, S) {
    const tables = (await q.showAllTables()).map((entry) => (typeof entry === 'string' ? entry : entry.tableName));

    if (!tables.includes('private_media_listen_days')) {
      await q.createTable('private_media_listen_days', {
        id: { type: S.BIGINT.UNSIGNED, primaryKey: true, autoIncrement: true, allowNull: false },
        user_id: { type: S.BIGINT.UNSIGNED, allowNull: false },
        day: { type: S.STRING(10), allowNull: false },
        seconds: { type: S.INTEGER.UNSIGNED, allowNull: false, defaultValue: 0 },
        updated_at: { type: S.DATE, allowNull: true },
      });
      await q.addIndex('private_media_listen_days', ['user_id', 'day'], {
        unique: true,
        name: 'pm_listen_days_user_day_unique',
      });
      await q.addIndex('private_media_listen_days', ['day', 'seconds'], {
        name: 'pm_listen_days_day_seconds_idx',
      });
    }

    if (!tables.includes('private_media_listen_stats')) {
      await q.createTable('private_media_listen_stats', {
        user_id: { type: S.BIGINT.UNSIGNED, primaryKey: true, allowNull: false },
        total_seconds: { type: S.INTEGER.UNSIGNED, allowNull: false, defaultValue: 0 },
        current_streak: { type: S.INTEGER.UNSIGNED, allowNull: false, defaultValue: 0 },
        longest_streak: { type: S.INTEGER.UNSIGNED, allowNull: false, defaultValue: 0 },
        last_listen_day: { type: S.STRING(10), allowNull: true },
        updated_at: { type: S.DATE, allowNull: true },
      });
    }
  },

  async down(q) {
    await q.dropTable('private_media_listen_days');
    await q.dropTable('private_media_listen_stats');
  },
};
