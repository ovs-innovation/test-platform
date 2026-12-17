import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import compression from 'compression';
import cookieParser from 'cookie-parser';
import path from 'path';
import { fileURLToPath } from 'url';
import fs from 'fs';

import { env } from './config/env.js';
import { razorpayWebhook, phonepeWebhook } from './controllers/paymentController.js';
import { apiLimiter } from './middleware/rateLimiter.js';
import { notFoundHandler, errorHandler } from './middleware/errorHandler.js';
import { publicCache, privateCache, noCache } from './middleware/httpCache.js';
import { requestLogger } from './middleware/requestLogger.js';

import authRoutes from './routes/authRoutes.js';
import inviteRoutes from './routes/inviteRoutes.js';
import assessmentRoutes from './routes/assessmentRoutes.js';
import questionRoutes from './routes/questionRoutes.js';
import sectionRoutes from './routes/sectionRoutes.js';
import attemptRoutes from './routes/attemptRoutes.js';
import questionBankRoutes from './routes/questionBankRoutes.js';
import adminRoutes from './routes/adminRoutes.js';
import publicRoutes from './routes/publicRoutes.js';
import testSeriesRoutes from './routes/testSeriesRoutes.js';
import paymentRoutes from './routes/paymentRoutes.js';
import notificationRoutes from './routes/notificationRoutes.js';
import studentRoutes from './routes/studentRoutes.js';
import studentReportRoutes from './routes/studentReportRoutes.js';
import institutionReportRoutes from './routes/institutionReportRoutes.js';
import institutionRoutes from './routes/institutionRoutes.js';
import uploadRoutes from './routes/uploadRoutes.js';
import ebookRoutes from './routes/ebookRoutes.js';
import aiTestRoutes from './routes/aiTestRoutes.js';
import aiAdminRoutes from './routes/aiAdminRoutes.js';
import blueprintRoutes from './routes/blueprintRoutes.js';
import pyqRoutes from './routes/pyqRoutes.js';

const app = express();

// Enable trust proxy (1 hop behind Nginx / Render / Cloudflare reverse proxy)
// This ensures req.ip correctly resolves the client's public IP rather than the proxy's IP,
// preventing global rate-limiter starvation across concurrent users.
app.set('trust proxy', 1);

const allowedOrigins = [
  'http://localhost:5173',
  'http://localhost:5174',
  'http://localhost:3000',
  'https://edvedum.com',
  'https://www.edvedum.com',
  'https://cbt.prosperrainfra.com',
  ...env.clientUrl
    .split(',')
    .map((origin) => origin.trim().replace(/\/$/, ''))
    .filter(Boolean),
];

// Response Compression (Gzip / Brotli)
app.use(compression({
  threshold: 1024, // Compress responses above 1KB
  filter: (req, res) => {
    if (req.headers['x-no-compression']) return false;
    return compression.filter(req, res);
  },
}));

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const uploadsDir = path.resolve(__dirname, '../uploads');
const ebooksDir = path.resolve(__dirname, '../public/ebooks');
const uploadDocsDir = path.resolve(__dirname, '../uploads/documents');

if (!fs.existsSync(uploadsDir)) {
  fs.mkdirSync(uploadsDir, { recursive: true });
}
if (!fs.existsSync(ebooksDir)) {
  fs.mkdirSync(ebooksDir, { recursive: true });
}
if (!fs.existsSync(uploadDocsDir)) {
  fs.mkdirSync(uploadDocsDir, { recursive: true });
}

// Security & infrastructure middleware
app.use(helmet({
  crossOriginResourcePolicy: { policy: 'cross-origin' },
  crossOriginEmbedderPolicy: false,
  frameguard: false,
}));
app.use(
  cors({
    origin(origin, callback) {
      if (!origin) return callback(null, true);
      const normalized = origin.replace(/\/$/, '');
      if (allowedOrigins.includes(normalized)) {
        return callback(null, origin);
      }
      return callback(null, false);
    },
    credentials: true,
  })
);
app.post('/api/payments/phonepe/webhook', express.raw({ type: '*/*' }), phonepeWebhook);
app.post('/api/payments/webhook', express.raw({ type: 'application/json' }), razorpayWebhook);
app.use(express.json({ limit: '150mb' }));
app.use(express.urlencoded({ extended: true, limit: '150mb' }));
app.use(cookieParser());
app.use('/uploads', (req, res, next) => {
  if (req.path.startsWith('/proctoring') || req.path.startsWith('proctoring')) {
    return res.status(403).json({
      error: 'Forbidden',
      message: 'Direct access to proctoring media is restricted. Use authenticated signed playback URLs.',
    });
  }
  if (req.path.startsWith('/paper_checking') || req.path.startsWith('paper_checking')) {
    return res.status(403).json({
      error: 'Forbidden',
      message: 'Direct access to paper checking files is restricted. Use authenticated institute or student endpoints.',
    });
  }
  res.removeHeader('X-Frame-Options');
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  res.setHeader('Content-Security-Policy', "frame-ancestors *");
  next();
}, express.static(uploadsDir), express.static(ebooksDir));
app.use('/ebooks', (req, res, next) => {
  if (req.path.startsWith('/paper_checking') || req.path.startsWith('paper_checking')) {
    return res.status(403).json({
      error: 'Forbidden',
      message: 'Direct access to paper checking files is restricted. Use authenticated institute or student endpoints.',
    });
  }
  res.removeHeader('X-Frame-Options');
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  res.setHeader('Content-Security-Policy', "frame-ancestors *");
  next();
}, express.static(ebooksDir), express.static(uploadDocsDir), express.static(uploadsDir));
app.use(requestLogger);
app.use(morgan(env.isProd ? 'combined' : 'dev'));

import { checkHealth, checkReadiness } from './controllers/healthController.js';

// Health & Database Readiness check (exempt from global rate limiting)
app.get('/api/health', checkHealth);
app.get('/api/health/ready', checkReadiness);

// Global rate limiting
app.use('/api', apiLimiter);

// Routes with optimized HTTP Cache-Control headers
app.use('/api/public', publicCache(60, 300), publicRoutes);
app.use('/api/ebooks', publicCache(120, 600), ebookRoutes);
app.use('/api/test-series', noCache, testSeriesRoutes);
app.use('/api/student', privateCache(15), studentRoutes);

// Other API Routes
app.use('/api/auth', authRoutes);
app.use('/api/invites', inviteRoutes);
app.use('/api/assessments', assessmentRoutes);
app.use('/api/questions', questionRoutes);
app.use('/api/sections', sectionRoutes);
app.use('/api/attempts', noCache, attemptRoutes);
app.use('/api/question-bank', questionBankRoutes);
app.use('/api/admin/ai', aiAdminRoutes);
app.use('/api/admin/blueprints', blueprintRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/payments', noCache, paymentRoutes);
app.use('/api/notifications', notificationRoutes);
app.use('/api/student/reports', studentReportRoutes);
app.use('/api/institution', institutionReportRoutes);
app.use('/api/institution', institutionRoutes);
app.use('/api/upload', uploadRoutes);
app.use('/api/tests', aiTestRoutes);
app.use('/api/pyq', noCache, pyqRoutes);

// 404 + error handling (must be last)
app.use(notFoundHandler);
app.use(errorHandler);

export default app;
