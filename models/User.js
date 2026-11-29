const mongoose = require("mongoose");

const userSchema = new mongoose.Schema({

  username: {
    type: String,
    required: true,
    unique: true,
    trim: true,
    minlength: 3,
    maxlength: 30,
  },

  email: {
    type: String,
    unique: true,
    sparse: true,
    trim: true,
    lowercase: true,
  },

  phone: {
    type: String,
    trim: true,
    unique: true,
    sparse: true,
  },

  password: {
    type: String,
    required: true,
    minlength: 6,
  },

  fullName: {
    type: String
  },

  bio: {
    type: String
  },

  profilePicture: {
    type: String
  },

  coverPhoto: {
    type: String
  },

  location: {
    type: String
  },

  hometown: {
    type: String
  },

  school: {
    type: String
  },

  occupation: {
    type: String
  },

  relationshipStatus: {
    type: String
  },

  website: {
    type: String
  },

  birthday: {
    type: Date
  },

  profileVisibility: {
    type: String,
    enum: ["public", "followers", "private"],
    default: "public"
  },

  notificationPreferences: {
    likes: { type: Boolean, default: true },
    comments: { type: Boolean, default: true },
    friendRequests: { type: Boolean, default: true },
    followers: { type: Boolean, default: true },
    messages: { type: Boolean, default: true }
  },

  followers: [
    {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User"
    }
  ],

  following: [
  {
    type: mongoose.Schema.Types.ObjectId,
    ref: "User"
  }
],

  coins: {
    type: Number,
    default: 0,
    min: 0
  },

  diamonds: {
    type: Number,
    default: 0,
    min: 0
  },

  cashBalance: {
    type: Number,
    default: 0,
    min: 0
  },

  savedPosts: [
    {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Post"
    }
  ],

// BENEDICT authorization and account moderation.
  role: {
    type: String,
    enum: ["user", "admin"],
    default: "user",
    required: true
  },

  accountStatus: {
    type: String,
    enum: ["active", "suspended", "banned"],
    default: "active",
    required: true
  },

  // Legacy plain-text field, kept only so old documents can be cleared.
resetCode: {
  type: String
},

// Reset codes are stored hashed.
resetCodeHash: {
  type: String
},

resetCodeExpires: {
  type: Date
},

resetCodeAttempts: {
  type: Number,
  default: 0
}

}, { timestamps: true });



module.exports = mongoose.model("User", userSchema);
