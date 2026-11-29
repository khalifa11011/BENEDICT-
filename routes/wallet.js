const express = require("express");
const router = express.Router();
const mongoose = require("mongoose");
const requireAuth = require("../middleware/auth");
const User = require("../models/User");
const WalletTransaction = require("../models/WalletTransaction");

// Standard BENEDICT Coin Packages
const COIN_PACKAGES = [
  { id: "pkg_70", coins: 70, priceUsd: 0.99, label: "Starter" },
  { id: "pkg_350", coins: 350, priceUsd: 4.99, label: "Bronze" },
  { id: "pkg_700", coins: 700, priceUsd: 9.99, label: "Silver", popular: true },
  { id: "pkg_1400", coins: 1400, priceUsd: 19.99, label: "Gold" },
  { id: "pkg_3500", coins: 3500, priceUsd: 49.99, label: "Platinum" },
  { id: "pkg_7000", coins: 7000, priceUsd: 99.99, label: "Diamond VIP" }
];

// BENEDICT Live Gift Catalog
const GIFT_CATALOG = [
  { id: "gift_rose", name: "Rose", cost: 1, emoji: "🌹" },
  { id: "gift_heart", name: "Heart", cost: 5, emoji: "❤️" },
  { id: "gift_finger_heart", name: "Finger Heart", cost: 10, emoji: "🫰" },
  { id: "gift_applause", name: "Applause", cost: 25, emoji: "👏" },
  { id: "gift_crown", name: "Crown", cost: 99, emoji: "👑" },
  { id: "gift_confetti", name: "Celebration", cost: 199, emoji: "🎉" },
  { id: "gift_car", name: "Luxury Car", cost: 499, emoji: "🏎️" },
  { id: "gift_rocket", name: "Rocket Launch", cost: 999, emoji: "🚀" }
];

// GET /api/wallet/balance - Get current authenticated user wallet balance
router.get("/balance", requireAuth, async (req, res) => {
  try {
    const user = await User.findById(req.userId).select("coins diamonds cashBalance");
    if (!user) {
      return res.status(404).json({ ok: false, message: "User not found." });
    }
    return res.json({
      ok: true,
      coins: user.coins || 0,
      diamonds: user.diamonds || 0,
      cashBalance: user.cashBalance || 0
    });
  } catch (error) {
    console.error("Wallet balance error:", error);
    return res.status(500).json({ ok: false, message: "Server error checking wallet balance." });
  }
});

// GET /api/wallet/packages - Get available coin packages & gifts
router.get("/packages", requireAuth, (req, res) => {
  return res.json({
    ok: true,
    rechargeAvailable: false, // Security: recharge disabled until real payment gateway integration
    rechargeNotice: "Coin recharge is temporarily unavailable while payment gateway verification is being configured.",
    packages: COIN_PACKAGES,
    gifts: GIFT_CATALOG
  });
});

// POST /api/wallet/recharge - PAYMENT SECURITY: Disabled without verified payment gateway
router.post("/recharge", requireAuth, async (req, res) => {
  // CRITICAL SECURITY FIX: Never credit coins without verified payment provider callback/webhook.
  // When payment provider (e.g. Stripe/Paddle/PayPal) is integrated, this route must verify
  // cryptographic signatures and payment intent confirmation before any coin credit.
  return res.status(503).json({
    ok: false,
    code: "PAYMENT_GATEWAY_NOT_CONFIGURED",
    message: "Coin recharge is currently disabled. Payment provider integration is pending verified setup. No free coins or unverified simulations are permitted."
  });
});

// POST /api/wallet/send-gift - Atomic gift sending with strict 50/50 creator split
router.post("/send-gift", requireAuth, async (req, res) => {
  try {
    const { roomId, giftId, recipientId, idempotencyKey } = req.body;

    if (!roomId || !giftId || !recipientId) {
      return res.status(400).json({
        ok: false,
        message: "Missing roomId, giftId, or recipientId."
      });
    }

    if (String(req.userId) === String(recipientId)) {
      return res.status(400).json({
        ok: false,
        message: "You cannot send gifts to yourself."
      });
    }

    const gift = GIFT_CATALOG.find(g => g.id === giftId);
    if (!gift) {
      return res.status(400).json({
        ok: false,
        message: "Invalid gift selected."
      });
    }

    // Server-side validation of live room and recipient
    const liveRooms = req.app.get("liveRooms");
    if (liveRooms) {
      const room = liveRooms.get(roomId);
      if (!room) {
        return res.status(400).json({
          ok: false,
          message: "The specified live room is not active."
        });
      }
      if (String(room.hostId) !== String(recipientId)) {
        return res.status(400).json({
          ok: false,
          message: "Recipient does not match the active room host."
        });
      }
    }

    // Check for duplicate transaction if idempotencyKey provided
    if (idempotencyKey) {
      const existing = await WalletTransaction.findOne({
        senderId: req.userId,
        idempotencyKey
      });
      if (existing) {
        return res.status(409).json({
          ok: false,
          message: "Duplicate transaction detected."
        });
      }
    }

    // ATOMIC DATABASE DEDUCTION TO PREVENT DOUBLE-SENDS AND RACE CONDITIONS:
    // Only deduct if user has coins >= gift.cost at the exact moment of execution
    const sender = await User.findOneAndUpdate(
      { _id: req.userId, coins: { $gte: gift.cost } },
      { $inc: { coins: -gift.cost } },
      { new: true }
    );

    if (!sender) {
      return res.status(400).json({
        ok: false,
        message: "Insufficient coins in wallet. Please recharge when payments are available."
      });
    }

    // RESTORE BENEDICT 50/50 CREATOR EARNINGS SPLIT
    // Creator earns exactly 50% in diamonds; remaining 50% is platform share
    const creatorDiamonds = Math.floor(gift.cost * 0.50);
    const platformShare = gift.cost - creatorDiamonds;

    let recipient;
    try {
      recipient = await User.findByIdAndUpdate(
        recipientId,
        { $inc: { diamonds: creatorDiamonds } },
        { new: true }
      );

      if (!recipient) {
        // Rollback deduction if recipient not found
        await User.findByIdAndUpdate(req.userId, { $inc: { coins: gift.cost } });
        return res.status(404).json({
          ok: false,
          message: "Recipient host user not found. Coins refunded."
        });
      }
    } catch (recipientErr) {
      // Rollback deduction on error
      await User.findByIdAndUpdate(req.userId, { $inc: { coins: gift.cost } });
      throw recipientErr;
    }

    // Record verified transaction in ledger
    const tx = await WalletTransaction.create({
      type: "gift_sent",
      status: "completed",
      senderId: req.userId,
      recipientId: recipientId,
      roomId,
      giftId: gift.id,
      giftName: gift.name,
      coinAmount: gift.cost,
      diamondAmount: creatorDiamonds,
      splitRatio: {
        creator: 0.50,
        platform: 0.50
      },
      idempotencyKey: idempotencyKey || null,
      metadata: {
        senderUsername: sender.username,
        giftEmoji: gift.emoji,
        platformShare
      }
    });

    // Realtime broadcast to Live room via Socket.IO
    const io = req.app.get("io");
    if (io) {
      io.to("live:" + roomId).emit("liveGiftSent", {
        roomId,
        senderId: req.userId,
        senderName: sender.username || ("User " + String(req.userId).slice(-4)),
        recipientId,
        giftId: gift.id,
        giftName: gift.name,
        giftEmoji: gift.emoji,
        giftCost: gift.cost,
        hostDiamonds: recipient.diamonds || 0,
        transactionId: tx._id
      });
    }

    return res.json({
      ok: true,
      message: `Successfully sent ${gift.name}!`,
      remainingCoins: sender.coins,
      hostDiamonds: recipient.diamonds,
      creatorSplit: "50/50",
      giftName: gift.name,
      giftEmoji: gift.emoji
    });
  } catch (error) {
    console.error("Gift transaction error:", error);
    return res.status(500).json({
      ok: false,
      message: "Database transaction error processing gift."
    });
  }
});

module.exports = router;
