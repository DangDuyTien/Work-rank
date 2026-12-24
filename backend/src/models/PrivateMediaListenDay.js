'use strict';

const { DataTypes } = require('sequelize');
const sequelize = require('../config/database');

/** Per-user, per-Vietnam-day listening time ledger (isolated Private Media table). */
const PrivateMediaListenDay = sequelize.define(
  'PrivateMediaListenDay',
  {
    id: { type: DataTypes.BIGINT.UNSIGNED, primaryKey: true, autoIncrement: true },
    userId: { type: DataTypes.BIGINT.UNSIGNED, allowNull: false, field: 'user_id' },
    day: { type: DataTypes.STRING(10), allowNull: false },
    seconds: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false, defaultValue: 0 },
  },
  {
    tableName: 'private_media_listen_days',
    underscored: true,
    timestamps: true,
    createdAt: false,
    indexes: [
      { unique: true, fields: ['user_id', 'day'], name: 'pm_listen_days_user_day_unique' },
      { fields: ['day', 'seconds'], name: 'pm_listen_days_day_seconds_idx' },
    ],
  },
);

module.exports = PrivateMediaListenDay;
