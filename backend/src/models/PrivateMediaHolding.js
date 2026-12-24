'use strict';

const { DataTypes } = require('sequelize');
const sequelize = require('../config/database');

/** Per-user inventory holdings on the Chợ Công Sở floor (isolated table). */
const PrivateMediaHolding = sequelize.define(
  'PrivateMediaHolding',
  {
    id: { type: DataTypes.BIGINT.UNSIGNED, primaryKey: true, autoIncrement: true },
    userId: { type: DataTypes.BIGINT.UNSIGNED, allowNull: false, field: 'user_id' },
    itemKey: { type: DataTypes.STRING(32), allowNull: false, field: 'item_key' },
    quantity: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false, defaultValue: 0 },
    avgCost: { type: DataTypes.DOUBLE, allowNull: false, defaultValue: 0, field: 'avg_cost' },
  },
  {
    tableName: 'private_media_holdings',
    underscored: true,
    timestamps: true,
    createdAt: false,
    indexes: [
      { unique: true, fields: ['user_id', 'item_key'], name: 'pm_holdings_user_item_unique' },
    ],
  },
);

module.exports = PrivateMediaHolding;
