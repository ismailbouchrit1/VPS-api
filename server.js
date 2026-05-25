/**
 * ============================================================================
 * RECIPE AUTOMATION VPS API
 * ============================================================================
 * Node.js + Express backend orchestrating:
 *  - Gemini API (content generation)
 *  - WordPress REST API (publishing + WPRM + SEO)
 *  - Pinterest API v5 (pin publishing)
 *  - ImgBB (image hosting)
 *  - Sharp (WebP conversion + template overlay)
 * ============================================================================
 */

require('dotenv').config();
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const winston = require('winston');

const recipeRoutes = require('./routes/recipe');
const wordpressRoutes = require('./routes/wordpress');
const pinterestRoutes = require('./routes/pinterest');

const app = express();
const PORT = process.env.PORT || 3000;
const API_KEY = process.env.VPS_API_KEY || 'your-secure-api-key';

// Logger
const logger = winston.createLogger({
  level: 'info',
  format: winston.format.combine(
    winston.format.timestamp(),
    winston.format.json()
  ),
  transports: [
    new winston.transports.Console(),
    new winston.transports.File({ filename: 'logs/error.log', level: 'error' }),
    new winston.transports.File({ filename: 'logs/combined.log' })
  ]
});

// Security middleware
app.use(helmet());
app.use(cors({
  origin: process.env.ALLOWED_ORIGINS?.split(',') || ['https://docs.google.com'],
  methods: ['POST', 'GET'],
  allowedHeaders: ['Content-Type', 'X-API-Key']
}));

// Rate limiting
const limiter = rateLimit({
  windowMs: 1 * 60 * 1000, // 1 minute
  max: 100,
  message: { error: 'Too many requests, please try again later.' }
});
app.use(limiter);

app.use(express.json({ limit: '50mb' }));

// API Key validation
app.use((req, res, next) => {
  const key = req.headers['x-api-key'];
  if (!key || key !== API_KEY) {
    return res.status(401).json({ error: 'Unauthorized: Invalid or missing API Key' });
  }
  next();
});

// Request logging
app.use((req, res, next) => {
  logger.info(`${req.method} ${req.path}`, { ip: req.ip });
  next();
});

// Health check
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// Routes
app.use('/api/recipe', recipeRoutes);
app.use('/api/wordpress', wordpressRoutes);
app.use('/api/pinterest', pinterestRoutes);

// Error handler
app.use((err, req, res, next) => {
  logger.error(err.stack);
  res.status(500).json({ error: 'Internal Server Error', message: err.message });
});

app.listen(PORT, () => {
  logger.info(`🚀 Recipe Automation VPS running on port ${PORT}`);
});

module.exports = { logger };
