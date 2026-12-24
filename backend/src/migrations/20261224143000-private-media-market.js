'use strict';

/** Chợ Công Sở wallet & holdings tables (isolated Private Media capability). */
module.exports = {
  async up(q, S) {
    const tables = (await q.showAllTables()).map((entry) => (typeof entry === 'string' ? entry : entry.tableName));

    if (!tables.includes('private_media_wallets')) {
      await q.createTable('private_media_wallets', {
        user_id: { type: S.BIGINT.UNSIGNED, primaryKey: true, allowNull: false },
        balance: { type: S.BIGINT, allowNull: false, defaultValue: 0 },
        total_earned: { type: S.BIGINT, allowNull: false, defaultValue: 0 },
        remainder_seconds: { type: S.INTEGER.UNSIGNED, allowNull: false, defaultValue: 0 },
        updated_at: { type: S.DATE, allowNull: true },
      });
    }

    if (!tables.includes('private_media_holdings')) {
      await q.createTable('private_media_holdings', {
        id: { type: S.BIGINT.UNSIGNED, primaryKey: true, autoIncrement: true, allowNull: false },
        user_id: { type: S.BIGINT.UNSIGNED, allowNull: false },
        item_key: { type: S.STRING(32), allowNull: false },
        quantity: { type: S.INTEGER.UNSIGNED, allowNull: false, defaultValue: 0 },
        avg_cost: { type: S.DOUBLE, allowNull: false, defaultValue: 0 },
        updated_at: { type: S.DATE, allowNull: true },
      });
      await q.addIndex('private_media_holdings', ['user_id', 'item_key'], {
        unique: true,
        name: 'pm_holdings_user_item_unique',
      });
    }
  },

  async down(q) {
    await q.dropTable('private_media_holdings');
    await q.dropTable('private_media_wallets');
  },
};
