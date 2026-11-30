const mongoose = require("mongoose");

const walletTransactionSchema = new mongoose.Schema({
  type: {
    type: String,
    enum: ["recharge", "gift_sent", "gift_received", "creator_cashout", "adjustment"],
    required: true
  },
  status: {
    type: String,
    enum: ["pending", "completed", "failed", "refunded"],
    default: "completed"
  },
  senderId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "User"
  },
  recipientId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "User"
  },
  roomId: {
    type: String
  },
  giftId: {
    type: String
  },
  giftName: {
    type: String
  },
  coinAmount: {
    type: Number,
    default: 0
  },
  diamondAmount: {
    type: Number,
    default: 0
  },
  cashAmount: {
    type: Number,
    default: 0
  },
  splitRatio: {
    creator: { type: Number, default: 0.50 },
    platform: { type: Number, default: 0.50 }
  },
  paymentProvider: {
    type: String,
    default: null
  },
  paymentTransactionId: {
    type: String,
    default: null
  },
  idempotencyKey: {
    type: String,
    default: null
  },
  lotDeductions: [
    {
      lotId: { type: String },
      coinsDeducted: { type: Number },
      remainingAfter: { type: Number }
    }
  ],
  metadata: {
    type: Object,
    default: {}
  },
  createdAt: {
    type: Date,
    default: Date.now
  }
});

// Database-enforced unique constraint for sender + idempotencyKey
// Only documents with a string idempotencyKey are indexed
walletTransactionSchema.index(
  { senderId: 1, idempotencyKey: 1 },
  {
    unique: true,
    partialFilterExpression: { idempotencyKey: { $type: "string" } }
  }
);

walletTransactionSchema.index({ senderId: 1, createdAt: -1 });
walletTransactionSchema.index({ recipientId: 1, createdAt: -1 });
walletTransactionSchema.index({ roomId: 1, createdAt: -1 });

module.exports = mongoose.model("WalletTransaction", walletTransactionSchema);
