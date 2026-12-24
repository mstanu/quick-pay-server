// Vercel Socket.IO entry point. All backend logic lives in ../index.js
process.env.QUICKPAY_MODE = "socket";
const { server } = require("../index");
module.exports = server;
