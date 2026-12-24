// Vercel REST API entry point. All backend logic lives in ../index.js
process.env.QUICKPAY_MODE = "api";
const { app } = require("../index");
module.exports = app;
