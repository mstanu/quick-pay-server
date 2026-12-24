
require("dotenv").config();

const express = require("express");
const cors = require("cors");
const jwt = require("jsonwebtoken");
const bcrypt = require("bcryptjs");
const mongoose = require("mongoose");

const app = express();

// =====================================
// 1. MIDDLEWARE & CONFIGURATION
// =====================================

const allowedOrigins = [
  "http://localhost:5173",
  "https://quick-pay-mauve.vercel.app",
  "https://quick-pay-1.onrender.com"
];

app.use(cors({
  origin: function (origin, callback) {
    if (!origin || allowedOrigins.includes(origin)) {
      return callback(null, true);
    }

    return callback(new Error("Not allowed by CORS"));
  },
  methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  allowedHeaders: ["Content-Type", "Authorization"],
  credentials: true
}));

app.use(express.json({ limit: "1mb" }));

// =====================================
// 2. MONGODB CONNECTION
// =====================================

const MONGO_URI = process.env.MONGO_URI ||
  `mongodb+srv://${encodeURIComponent(process.env.DB_USER || "")}:${encodeURIComponent(process.env.DB_PASS || "")}@cluster0.tqhjpka.mongodb.net/quickpay?retryWrites=true&w=majority&appName=Cluster0`;

let dbConnectionPromise = null;

async function connectDB() {
  if (mongoose.connection.readyState === 1) {
    return;
  }

  if (!process.env.MONGO_URI &&
      (!process.env.DB_USER || !process.env.DB_PASS)) {
    throw new Error("MongoDB environment variables are missing");
  }

  if (!dbConnectionPromise) {
    dbConnectionPromise = mongoose.connect(MONGO_URI, {
      serverSelectionTimeoutMS: 15000,
      connectTimeoutMS: 15000,
      maxPoolSize: 10,
      bufferCommands: false
    })
    .then(() => {
      console.log("MongoDB connected successfully");
    })
    .catch((error) => {
      dbConnectionPromise = null;
      console.error("MongoDB connection error:", error.message);
      throw error;
    });
  }

  return dbConnectionPromise;
}

// Health check: does not require MongoDB
app.get("/api/health", (req, res) => {
  res.status(200).json({
    success: true,
    message: "QuickPay API is running",
    database: mongoose.connection.readyState === 1
      ? "Connected"
      : "Not connected"
  });
});

// Database middleware
app.use(async (req, res, next) => {
  try {
    await connectDB();
    next();
  } catch (error) {
    console.error("Database middleware error:", error.message);

    if (!res.headersSent) {
      return res.status(503).json({
        success: false,
        message: "Database connection failed"
      });
    }
  }
});

// =====================================
// 3. DATABASE SCHEMAS
// =====================================

// USER SCHEMA

const UserSchema = new mongoose.Schema({
  name: {
    type: String,
    required: true,
    trim: true
  },
  pin: {
    type: String,
    required: true
  },
  mobile: {
    type: String,
    required: true,
    unique: true
  },
  email: {
    type: String,
    required: true,
    unique: true,
    lowercase: true,
    trim: true
  },
  nid: {
    type: String,
    required: true,
    unique: true
  },
  accountType: {
    type: String,
    enum: ["user", "agent", "admin"],
    required: true
  },
  balance: {
    type: Number,
    default: 0
  },
  isApproved: {
    type: Boolean,
    default: false
  },
  isBlocked: {
    type: Boolean,
    default: false
  }
}, { timestamps: true });

const User = mongoose.models.User ||
  mongoose.model("User", UserSchema);


// TRANSACTION SCHEMA

const TransactionSchema = new mongoose.Schema({
  senderId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "User",
    required: true
  },
  recipientId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "User",
    required: true
  },
  amount: {
    type: Number,
    required: true
  },
  transactionId: {
    type: String,
    unique: true,
    required: true
  },
  transactionType: {
    type: String,
    enum: ["send-money", "cash-in", "cash-out"],
    default: "send-money"
  },
  timestamp: {
    type: Date,
    default: Date.now
  },
  status: {
    type: String,
    enum: ["Completed", "Pending", "Failed"],
    default: "Completed"
  }
}, { timestamps: true });

const Transaction = mongoose.models.Transaction ||
  mongoose.model("Transaction", TransactionSchema);


// NOTIFICATION SCHEMA

const NotificationSchema = new mongoose.Schema({
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "User",
    required: true
  },
  message: {
    type: String,
    required: true
  },
  timestamp: {
    type: Date,
    default: Date.now
  },
  isRead: {
    type: Boolean,
    default: false
  }
});

const Notification = mongoose.models.Notification ||
  mongoose.model("Notification", NotificationSchema);


// REQUEST SCHEMA

const RequestSchema = new mongoose.Schema({
  agentId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "User",
    required: true
  },
  type: {
    type: String,
    enum: ["cash-request", "withdraw-request"],
    required: true
  },
  amount: {
    type: Number,
    required: true
  },
  status: {
    type: String,
    enum: ["pending", "approved", "rejected"],
    default: "pending"
  },
  createdAt: {
    type: Date,
    default: Date.now
  }
});

const Request = mongoose.models.Request ||
  mongoose.model("Request", RequestSchema);


// =====================================
// 4. NOTIFICATION FUNCTIONS
// =====================================

const sendNotification = async (userId, message) => {
  return await Notification.create({
    userId,
    message
  });
};

const notifyAdmins = async (message) => {
  const admins = await User.find({
    accountType: "admin"
  }).select("_id");

  await Promise.all(
    admins.map(admin =>
      sendNotification(admin._id, message)
    )
  );
};


// =====================================
// 5. AUTHENTICATION MIDDLEWARE
// =====================================

const verifyToken = (req, res, next) => {
  const authHeader = req.headers.authorization;

  const token = authHeader?.startsWith("Bearer ")
    ? authHeader.split(" ")[1]
    : null;

  if (!token) {
    return res.status(401).json({
      message: "Unauthorized"
    });
  }

  if (!process.env.ACCESS_TOKEN_SECRET) {
    return res.status(500).json({
      message: "JWT secret is not configured"
    });
  }

  jwt.verify(
    token,
    process.env.ACCESS_TOKEN_SECRET,
    (err, decoded) => {
      if (err) {
        return res.status(403).json({
          message: "Invalid or expired token"
        });
      }

      req.user = decoded;
      next();
    }
  );
};


// =====================================
// 6. ROOT ROUTE
// =====================================

app.get("/", (req, res) => {
  res.status(200).json({
    success: true,
    message: "QuickPay Server is running!",
    status: "Online"
  });
});


// =====================================
// 7. USER REGISTRATION
// =====================================

app.post("/api/auth/register", async (req, res) => {
  try {
    const {
      name,
      pin,
      mobile,
      email,
      accountType,
      nid
    } = req.body;

    if (!name || !pin || !mobile || !email || !accountType || !nid) {
      return res.status(400).json({
        message: "All fields are required"
      });
    }

    if (!/^\d{4,6}$/.test(String(pin))) {
      return res.status(400).json({
        message: "PIN must contain 4 to 6 digits"
      });
    }

    if (!["user", "agent"].includes(accountType)) {
      return res.status(400).json({
        message: "Invalid account type"
      });
    }

    const normalizedEmail = String(email).trim().toLowerCase();

    const existingUser = await User.findOne({
      $or: [
        { mobile },
        { email: normalizedEmail },
        { nid }
      ]
    });

    if (existingUser) {
      return res.status(400).json({
        message: "Mobile, email or NID already exists"
      });
    }

    const hashedPin = await bcrypt.hash(String(pin), 10);

    const newUser = new User({
      name,
      pin: hashedPin,
      mobile,
      email: normalizedEmail,
      nid,
      accountType,
      balance: accountType === "agent" ? 100000 : 40,
      isApproved: accountType === "user"
    });

    await newUser.save();

    res.status(201).json({
      message: "Registration successful",
      userId: newUser._id
    });

  } catch (error) {
    console.error("Registration Error:", error);

    if (error.code === 11000) {
      return res.status(400).json({
        message: "Mobile, email or NID already exists"
      });
    }

    res.status(500).json({
      message: "Error registering user"
    });
  }
});


// =====================================
// 8. USER LOGIN
// =====================================

app.post("/api/auth/login", async (req, res) => {
  try {
    const { identifier, pin } = req.body;

    if (!identifier || !pin) {
      return res.status(400).json({
        message: "Identifier and PIN are required"
      });
    }

    const user = await User.findOne({
      $or: [
        { mobile: identifier },
        { email: String(identifier).toLowerCase() }
      ]
    });

    if (!user) {
      return res.status(400).json({
        message: "Invalid credentials"
      });
    }

    if (user.isBlocked) {
      return res.status(403).json({
        message: "Your account is blocked"
      });
    }

    if (user.accountType === "agent" && !user.isApproved) {
      return res.status(403).json({
        message: "Your agent account is not approved"
      });
    }

    const isMatch = await bcrypt.compare(String(pin), user.pin);

    if (!isMatch) {
      return res.status(400).json({
        message: "Invalid credentials"
      });
    }

    if (!process.env.ACCESS_TOKEN_SECRET) {
      throw new Error("ACCESS_TOKEN_SECRET is missing");
    }

    const token = jwt.sign(
      {
        userId: user._id,
        accountType: user.accountType
      },
      process.env.ACCESS_TOKEN_SECRET,
      { expiresIn: "1h" }
    );

    res.json({
      message: "Login successful",
      token,
      userId: user._id
    });

  } catch (error) {
    console.error("Login Error:", error);

    res.status(500).json({
      message: "Error logging in"
    });
  }
});


// =====================================
// 9. CURRENT USER
// =====================================

app.get("/api/users/me", verifyToken, async (req, res) => {
  try {
    const user = await User.findById(
      req.user.userId
    ).select("-pin");

    if (!user) {
      return res.status(404).json({
        message: "User not found"
      });
    }

    res.json(user);

  } catch (error) {
    console.error("Current User Error:", error);

    res.status(500).json({
      message: "Error fetching user details"
    });
  }
});


// =====================================
// 10. SEND MONEY
// =====================================

app.post(
  "/api/transactions/send-money",
  verifyToken,
  async (req, res) => {
    try {
      const { recipientMobile, amount } = req.body;

      const numericAmount = Number(amount);

      if (
        !recipientMobile ||
        !Number.isFinite(numericAmount) ||
        numericAmount < 50
      ) {
        return res.status(400).json({
          message: "Minimum amount to send is 50 Taka"
        });
      }

      const sender = await User.findById(req.user.userId);

      const recipient = await User.findOne({
        mobile: recipientMobile
      });

      const admin = await User.findOne({
        accountType: "admin"
      });

      if (!sender || sender.isBlocked) {
        return res.status(403).json({
          message: "Sender account unavailable"
        });
      }

      if (!recipient) {
        return res.status(404).json({
          message: "Recipient not found"
        });
      }

      if (recipient.isBlocked) {
        return res.status(403).json({
          message: "Recipient account is blocked"
        });
      }

      if (sender._id.equals(recipient._id)) {
        return res.status(400).json({
          message: "Cannot send money to yourself"
        });
      }

      const sendFee = numericAmount > 100 ? 5 : 0;
      const totalDeduction = numericAmount + sendFee;

      if (sender.balance < totalDeduction) {
        return res.status(400).json({
          message: "Insufficient balance"
        });
      }

      if (sendFee > 0 && !admin) {
        return res.status(500).json({
          message: "Admin account not configured"
        });
      }

      sender.balance -= totalDeduction;
      recipient.balance += numericAmount;

      if (sendFee > 0) {
        admin.balance += sendFee;
      }

      const transaction = new Transaction({
        senderId: sender._id,
        recipientId: recipient._id,
        amount: numericAmount,
        transactionId: `TXN${Date.now()}`,
        transactionType: "send-money",
        status: "Completed"
      });

      await sender.save();
      await recipient.save();

      if (sendFee > 0) {
        await admin.save();
      }

      await transaction.save();

      await sendNotification(
        sender._id,
        `You sent ${numericAmount} Taka to ${recipient.mobile}.`
      );

      await sendNotification(
        recipient._id,
        `You received ${numericAmount} Taka from ${sender.mobile}.`
      );

      res.status(200).json({
        message: "Transaction successful",
        transaction
      });

    } catch (error) {
      console.error("Send Money Error:", error);

      res.status(500).json({
        message: "Transaction failed"
      });
    }
  }
);


// =====================================
// 11. CASH IN
// =====================================

app.post(
  "/api/transactions/cash-in",
  verifyToken,
  async (req, res) => {
    try {
      const { agentMobile, amount, pin } = req.body;
      const numericAmount = Number(amount);

      if (
        !agentMobile ||
        !pin ||
        !Number.isFinite(numericAmount) ||
        numericAmount <= 0
      ) {
        return res.status(400).json({
          message: "Invalid cash-in information"
        });
      }

      const agent = await User.findOne({
        mobile: agentMobile,
        accountType: "agent"
      });

      const user = await User.findById(req.user.userId);

      if (!agent || !agent.isApproved || agent.isBlocked) {
        return res.status(404).json({
          message: "Approved agent not found"
        });
      }

      if (!user || user.isBlocked) {
        return res.status(403).json({
          message: "User account unavailable"
        });
      }

      const isPinCorrect = await bcrypt.compare(
        String(pin),
        agent.pin
      );

      if (!isPinCorrect) {
        return res.status(400).json({
          message: "Invalid agent PIN"
        });
      }

      if (agent.balance < numericAmount) {
        return res.status(400).json({
          message: "Agent does not have enough balance"
        });
      }

      agent.balance -= numericAmount;
      user.balance += numericAmount;

      const transaction = new Transaction({
        senderId: agent._id,
        recipientId: user._id,
        amount: numericAmount,
        transactionId: `TXN${Date.now()}`,
        transactionType: "cash-in",
        status: "Completed"
      });

      await agent.save();
      await user.save();
      await transaction.save();

      await sendNotification(
        user._id,
        `You successfully cashed in ${numericAmount} Taka through Agent ${agent.mobile}.`
      );

      res.status(200).json({
        message: "Cash-In successful",
        balance: user.balance,
        transaction
      });

    } catch (error) {
      console.error("Cash-In Error:", error);

      res.status(500).json({
        message: "Cash-in failed"
      });
    }
  }
);


// =====================================
// 12. CASH OUT
// =====================================

app.post(
  "/api/transactions/cash-out",
  verifyToken,
  async (req, res) => {
    try {
      const { agentMobile, amount, pin } = req.body;
      const numericAmount = Number(amount);

      if (
        !agentMobile ||
        !pin ||
        !Number.isFinite(numericAmount) ||
        numericAmount <= 0
      ) {
        return res.status(400).json({
          message: "Invalid cash-out information"
        });
      }

      const user = await User.findById(req.user.userId);

      const agent = await User.findOne({
        mobile: agentMobile,
        accountType: "agent"
      });

      if (!user || user.isBlocked) {
        return res.status(403).json({
          message: "User account unavailable"
        });
      }

      if (!agent || !agent.isApproved || agent.isBlocked) {
        return res.status(404).json({
          message: "Approved agent not found"
        });
      }

      const isPinCorrect = await bcrypt.compare(
        String(pin),
        user.pin
      );

      if (!isPinCorrect) {
        return res.status(400).json({
          message: "Invalid PIN"
        });
      }

      const cashOutFee = numericAmount * 0.015;
      const totalDeduction = numericAmount + cashOutFee;

      if (user.balance < totalDeduction) {
        return res.status(400).json({
          message: "Insufficient balance"
        });
      }

      user.balance -= totalDeduction;
      agent.balance += numericAmount;

      const transaction = new Transaction({
        senderId: user._id,
        recipientId: agent._id,
        amount: numericAmount,
        transactionId: `TXN${Date.now()}`,
        transactionType: "cash-out",
        status: "Completed"
      });

      await user.save();
      await agent.save();
      await transaction.save();

      await sendNotification(
        user._id,
        `You successfully withdrew ${numericAmount} Taka through Agent ${agent.mobile}.`
      );

      res.status(200).json({
        message: "Cash-Out successful",
        balance: user.balance,
        transaction
      });

    } catch (error) {
      console.error("Cash-Out Error:", error);

      res.status(500).json({
        message: "Cash-out failed"
      });
    }
  }
);


// =====================================
// 13. USER TRANSACTION HISTORY
// =====================================

app.get(
  "/api/transactions/history",
  verifyToken,
  async (req, res) => {
    try {
      const userId = req.user.userId;

      const transactions = await Transaction.find({
        $or: [
          { senderId: userId },
          { recipientId: userId }
        ]
      })
        .populate("senderId", "name mobile")
        .populate("recipientId", "name mobile")
        .sort({ createdAt: -1 });

      const formattedTransactions = transactions.map(tx => {
        const isSender =
          tx.senderId?._id.toString() === userId.toString();

        return {
          _id: tx._id,
          transactionId: tx.transactionId,
          senderId: tx.senderId,
          recipientId: tx.recipientId,
          amount: tx.amount,
          status: tx.status,
          timestamp: tx.timestamp,
          transactionType: isSender
            ? tx.transactionType === "cash-out"
              ? "cash-out"
              : "sent"
            : tx.transactionType === "cash-in"
              ? "cash-in"
              : "received"
        };
      });

      res.status(200).json(formattedTransactions);

    } catch (error) {
      console.error("Fetch Transactions Error:", error);

      res.status(500).json({
        message: "Failed to fetch transactions"
      });
    }
  }
);


// =====================================
// 14. NOTIFICATIONS
// =====================================

app.get(
  "/api/notifications",
  verifyToken,
  async (req, res) => {
    try {
      const notifications = await Notification.find({
        userId: req.user.userId
      }).sort({ timestamp: -1 });

      res.status(200).json(notifications);

    } catch (error) {
      console.error("Notifications Error:", error);

      res.status(500).json({
        message: "Failed to fetch notifications"
      });
    }
  }
);


app.put(
  "/api/notifications/read-all",
  verifyToken,
  async (req, res) => {
    try {
      await Notification.updateMany(
        {
          userId: req.user.userId,
          isRead: false
        },
        {
          $set: { isRead: true }
        }
      );

      res.status(200).json({
        message: "All notifications marked as read"
      });

    } catch (error) {
      console.error("Read Notifications Error:", error);

      res.status(500).json({
        message: "Failed to mark notifications as read"
      });
    }
  }
);


// =====================================
// 15. ADMIN MIDDLEWARE
// =====================================

const verifyAdmin = async (req, res, next) => {
  try {
    const admin = await User.findById(req.user.userId);

    if (!admin || admin.accountType !== "admin") {
      return res.status(403).json({
        message: "Access Denied"
      });
    }

    if (admin.isBlocked) {
      return res.status(403).json({
        message: "Admin account is blocked"
      });
    }

    req.admin = admin;
    next();

  } catch (error) {
    console.error("Admin Verification Error:", error);

    res.status(500).json({
      message: "Admin verification failed"
    });
  }
};


// =====================================
// 16. ADMIN - ALL USERS
// =====================================

app.get(
  "/api/admin/users",
  verifyToken,
  verifyAdmin,
  async (req, res) => {
    try {
      const users = await User.find()
        .select("_id name mobile email accountType balance isApproved isBlocked");

      res.status(200).json(users);

    } catch (error) {
      res.status(500).json({
        message: "Error fetching users"
      });
    }
  }
);


// =====================================
// 17. ADMIN - SEARCH USERS
// =====================================

app.get(
  "/api/admin/users/search",
  verifyToken,
  verifyAdmin,
  async (req, res) => {
    try {
      const { mobile } = req.query;

      const filter = {};

      if (mobile) {
        filter.mobile = {
          $regex: mobile,
          $options: "i"
        };
      }

      const users = await User.find(filter)
        .select("_id name mobile accountType balance");

      res.status(200).json(users);

    } catch (error) {
      res.status(500).json({
        message: "Failed to search users"
      });
    }
  }
);


// =====================================
// 18. ADMIN - APPROVE AGENT
// =====================================

app.post(
  "/api/admin/approve-agent",
  verifyToken,
  verifyAdmin,
  async (req, res) => {
    try {
      const { agentId } = req.body;

      const agent = await User.findById(agentId);

      if (!agent || agent.accountType !== "agent") {
        return res.status(404).json({
          message: "Agent not found"
        });
      }

      agent.isApproved = true;
      await agent.save();

      await sendNotification(
        agent._id,
        "Your agent account has been approved."
      );

      res.status(200).json({
        message: "Agent approved successfully"
      });

    } catch (error) {
      console.error("Approve Agent Error:", error);

      res.status(500).json({
        message: "Error approving agent"
      });
    }
  }
);


// =====================================
// 19. ADMIN - BLOCK USER
// =====================================

app.post(
  "/api/admin/block-user",
  verifyToken,
  verifyAdmin,
  async (req, res) => {
    try {
      const { userId } = req.body;

      const user = await User.findById(userId);

      if (!user) {
        return res.status(404).json({
          message: "User not found"
        });
      }

      user.isBlocked = true;
      await user.save();

      await sendNotification(
        user._id,
        "Your account has been blocked."
      );

      res.status(200).json({
        message: "User blocked successfully"
      });

    } catch (error) {
      console.error("Block User Error:", error);

      res.status(500).json({
        message: "Error blocking user"
      });
    }
  }
);


// =====================================
// 20. ADMIN - PENDING REQUESTS
// =====================================

app.get(
  "/api/admin/pending-requests",
  verifyToken,
  verifyAdmin,
  async (req, res) => {
    try {
      const pendingRequests = await Request.find({
        status: "pending"
      })
        .populate("agentId", "name mobile balance")
        .sort({ createdAt: -1 });

      res.status(200).json(pendingRequests);

    } catch (error) {
      console.error("Pending Requests Error:", error);

      res.status(500).json({
        message: "Failed to fetch pending requests"
      });
    }
  }
);


// =====================================
// 21. ADMIN - APPROVE REQUEST
// =====================================

app.put(
  "/api/admin/approve-request/:requestId",
  verifyToken,
  verifyAdmin,
  async (req, res) => {
    try {
      const request = await Request.findById(
        req.params.requestId
      );

      if (!request) {
        return res.status(404).json({
          message: "Request not found"
        });
      }

      if (request.status !== "pending") {
        return res.status(400).json({
          message: "Request already processed"
        });
      }

      const agent = await User.findById(request.agentId);

      if (!agent) {
        return res.status(404).json({
          message: "Agent not found"
        });
      }

      if (request.type === "cash-request") {
        agent.balance += request.amount;

      } else if (request.type === "withdraw-request") {
        if (agent.balance < request.amount) {
          return res.status(400).json({
            message: "Insufficient agent balance"
          });
        }

        agent.balance -= request.amount;
      }

      request.status = "approved";

      await agent.save();
      await request.save();

      await sendNotification(
        agent._id,
        `Your ${request.type.replace("-", " ")} request was approved.`
      );

      res.status(200).json({
        message: "Request approved successfully",
        balance: agent.balance
      });

    } catch (error) {
      console.error("Approve Request Error:", error);

      res.status(500).json({
        message: "Failed to approve request"
      });
    }
  }
);


// =====================================
// 22. ADMIN - REJECT REQUEST
// =====================================

app.put(
  "/api/admin/reject-request/:requestId",
  verifyToken,
  verifyAdmin,
  async (req, res) => {
    try {
      const request = await Request.findById(
        req.params.requestId
      );

      if (!request) {
        return res.status(404).json({
          message: "Request not found"
        });
      }

      if (request.status !== "pending") {
        return res.status(400).json({
          message: "Request already processed"
        });
      }

      request.status = "rejected";
      await request.save();

      await sendNotification(
        request.agentId,
        "Your request was rejected."
      );

      res.status(200).json({
        message: "Request rejected successfully"
      });

    } catch (error) {
      console.error("Reject Request Error:", error);

      res.status(500).json({
        message: "Failed to reject request"
      });
    }
  }
);


// =====================================
// 23. ADMIN - USER TRANSACTIONS
// =====================================

app.get(
  "/api/admin/transactions/:userId",
  verifyToken,
  verifyAdmin,
  async (req, res) => {
    try {
      const { userId } = req.params;

      if (!mongoose.Types.ObjectId.isValid(userId)) {
        return res.status(400).json({
          message: "Invalid user ID"
        });
      }

      const transactions = await Transaction.find({
        $or: [
          { senderId: userId },
          { recipientId: userId }
        ]
      })
        .populate("senderId", "name mobile")
        .populate("recipientId", "name mobile")
        .sort({ createdAt: -1 });

      res.status(200).json(transactions);

    } catch (error) {
      console.error("Admin Transactions Error:", error);

      res.status(500).json({
        message: "Failed to fetch transactions"
      });
    }
  }
);


// =====================================
// 24. BALANCE DETAILS
// =====================================

app.get(
  "/api/balance",
  verifyToken,
  async (req, res) => {
    try {
      const user = await User.findById(req.user.userId);

      if (!user) {
        return res.status(404).json({
          message: "User not found"
        });
      }

      const response = {
        accountType: user.accountType
      };

      if (
        user.accountType === "user" ||
        user.accountType === "agent"
      ) {
        response.balance = user.balance;
      }

      if (user.accountType === "admin") {
        const totalSystemBalance = await User.aggregate([
          {
            $group: {
              _id: null,
              totalMoney: { $sum: "$balance" }
            }
          }
        ]);

        response.totalMoney = totalSystemBalance.length
          ? totalSystemBalance[0].totalMoney
          : 0;

        response.adminIncome = user.balance;
      }

      res.status(200).json(response);

    } catch (error) {
      console.error("Balance Error:", error);

      res.status(500).json({
        message: "Failed to retrieve balance"
      });
    }
  }
);


// =====================================
// 25. AGENT - CASH REQUEST
// =====================================

app.post(
  "/api/agent/cash-request",
  verifyToken,
  async (req, res) => {
    try {
      const agent = await User.findById(req.user.userId);

      if (
        !agent ||
        agent.accountType !== "agent" ||
        !agent.isApproved ||
        agent.isBlocked
      ) {
        return res.status(403).json({
          message: "Only approved agents can request cash"
        });
      }

      const existingRequest = await Request.findOne({
        agentId: agent._id,
        type: "cash-request",
        status: "pending"
      });

      if (existingRequest) {
        return res.status(400).json({
          message: "A cash request is already pending"
        });
      }

      const request = new Request({
        agentId: agent._id,
        type: "cash-request",
        amount: 100000
      });

      await request.save();

      await notifyAdmins(
        `Agent ${agent.mobile} requested 100,000 Taka cash recharge.`
      );

      res.status(200).json({
        message: "Cash request submitted"
      });

    } catch (error) {
      console.error("Cash Request Error:", error);

      res.status(500).json({
        message: "Failed to request cash"
      });
    }
  }
);


// =====================================
// 26. AGENT - WITHDRAW REQUEST
// =====================================

app.post(
  "/api/agent/withdraw-request",
  verifyToken,
  async (req, res) => {
    try {
      const agent = await User.findById(req.user.userId);

      if (
        !agent ||
        agent.accountType !== "agent" ||
        !agent.isApproved ||
        agent.isBlocked
      ) {
        return res.status(403).json({
          message: "Only approved agents can request withdrawal"
        });
      }

      if (agent.balance < 500) {
        return res.status(400).json({
          message: "Minimum withdraw amount is 500 Taka"
        });
      }

      const existingRequest = await Request.findOne({
        agentId: agent._id,
        type: "withdraw-request",
        status: "pending"
      });

      if (existingRequest) {
        return res.status(400).json({
          message: "A withdrawal request is already pending"
        });
      }

      const request = new Request({
        agentId: agent._id,
        type: "withdraw-request",
        amount: agent.balance
      });

      await request.save();

      await notifyAdmins(
        `Agent ${agent.mobile} requested withdrawal of ${request.amount} Taka.`
      );

      res.status(200).json({
        message: "Withdraw request submitted"
      });

    } catch (error) {
      console.error("Withdraw Request Error:", error);

      res.status(500).json({
        message: "Failed to request withdrawal"
      });
    }
  }
);


// =====================================
// 27. AGENT - TRANSACTION HISTORY
// =====================================

app.get(
  "/api/agent/transactions",
  verifyToken,
  async (req, res) => {
    try {
      const agentId = req.user.userId;

      const agent = await User.findById(agentId);

      if (
        !agent ||
        agent.accountType !== "agent"
      ) {
        return res.status(403).json({
          message: "Only agents can view their transactions"
        });
      }

      const requests = await Request.find({
        agentId
      })
        .sort({ createdAt: -1 })
        .limit(100);

      const transactions = await Transaction.find({
        $or: [
          { senderId: agentId },
          { recipientId: agentId }
        ]
      })
        .populate("senderId", "name mobile")
        .populate("recipientId", "name mobile")
        .sort({ createdAt: -1 })
        .limit(100);

      const fullHistory = [
        ...requests.map(request => ({
          ...request.toObject(),
          recordType: "request"
        })),
        ...transactions.map(transaction => ({
          ...transaction.toObject(),
          recordType: "transaction"
        }))
      ].sort(
        (a, b) =>
          new Date(b.createdAt || b.timestamp) -
          new Date(a.createdAt || a.timestamp)
      );

      res.status(200).json(
        fullHistory.slice(0, 100)
      );

    } catch (error) {
      console.error("Agent History Error:", error);

      res.status(500).json({
        message: "Failed to fetch transactions"
      });
    }
  }
);


// =====================================
// 28. 404 HANDLER
// =====================================

app.use((req, res) => {
  res.status(404).json({
    success: false,
    message: "API route not found",
    path: req.originalUrl
  });
});


// =====================================
// 29. ERROR HANDLER
// =====================================

app.use((err, req, res, next) => {
  console.error("Server Error:", err.message);

  if (res.headersSent) {
    return next(err);
  }

  res.status(500).json({
    success: false,
    message: "Internal server error"
  });
});


// =====================================
// 30. EXPORT & LOCAL SERVER
// =====================================

module.exports = app;

if (require.main === module) {
  const PORT = process.env.PORT || 5000;

  app.listen(PORT, () => {
    console.log(`QuickPay Server is running on port ${PORT}`);
  });
}
