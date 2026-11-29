const mongoose = require("mongoose");

const walletTransactionSchema = new mongoose.Schema({
  user: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "User",
    required: true
  },
  type: {
    type: String,
    enum: ["recharge", "gift_sent", "gift_received"],
    required: true
  },
  coins: {
    type: Number,
    default: 0
  },
  diamonds: {
    type: Number,
    default: 0
  },
  amountUsd: {
    type: Number,
    default: 0
  },
  packageId: {
    type: String
  },
  giftName: {
    type: String
  },
  giftEmoji: {
    type: String
  },
  roomId: {
    type: String
  },
  recipient: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "User"
  },
  sender: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "User"
  },
  status: {
    type: String,
    enum: ["completed", "pending", "failed"],
    default: "completed"
  }
}, { timestamps: true });

module.exports = mongoose.model("WalletTransaction", walletTransactionSchema);
