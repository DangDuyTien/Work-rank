'use strict';

const { DataTypes } = require('sequelize');
const sequelize = require('../config/database');

/** Per-user wallet for the Chợ Công Sở listening economy (isolated table). */
const PrivateMediaWallet = sequelize.define(
  'PrivateMediaWallet',
  {
    userId: { type: DataTypes.BIGINT.UNSIGNED, primaryKey: true, allowNull: false, field: 'user_id' },
    balance: { type: DataTypes.BIGINT, allowNull: false, defaultValue: 0 },
    totalEarned: { type: DataTypes.BIGINT, allowNull: false, defaultValue: 0, field: 'total_earned' },
    remainderSeconds: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false, defaultValue: 0, field: 'remainder_seconds' },
  },
  {
    tableName: 'private_media_wallets',
    underscored: true,
    timestamps: true,
    createdAt: false,
  },
);

module.exports = PrivateMediaWallet;
