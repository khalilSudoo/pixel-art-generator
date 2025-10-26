import { rateLimit } from '../lib/rate-limit.js';
import { verifyRecaptcha } from '../lib/recaptcha.js';

// Create rate limiter instance
const createRateLimiter = () => {
  return rateLimit({
    interval: 60 * 1000, // 1 minute
    uniqueTokenPerInterval: 500,
  });
};

const rateLimiter = createRateLimiter();

export default async function handler(req, res) {
  // Set CORS headers
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, x-api-key');

  // Handle preflight request
  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    // 1. Verify API Key
    const clientApiKey = req.headers['x-api-key'];
    const serverApiKey = process.env.SERVER_API_KEY;
    
    if (!serverApiKey || clientApiKey !== serverApiKey) {
      return res.status(401).json({ error: 'Invalid API key' });
    }

    // 2. Rate Limiting by IP
    const clientIP = req.headers['x-forwarded-for'] || req.connection.remoteAddress;
    try {
      await rateLimiter.check(res, 10, clientIP); // 10 requests per minute
    } catch {
      return res.status(429).json({ error: 'Rate limit exceeded' });
    }

    const { inputs, recaptchaToken } = req.body;

    if (!inputs || typeof inputs !== 'string') {
      return res.status(400).json({ error: 'Invalid inputs' });
    }

    // 3. Verify reCAPTCHA (REQUIRED)
    if (!process.env.RECAPTCHA_SECRET_KEY) {
      return res.status(500).json({ error: 'Server configuration error: reCAPTCHA not configured' });
    }

    if (!recaptchaToken) {
      return res.status(400).json({ error: 'reCAPTCHA token required' });
    }
    
    const recaptchaValid = await verifyRecaptcha(recaptchaToken);
    if (!recaptchaValid) {
      return res.status(400).json({ error: 'Invalid reCAPTCHA verification. Please refresh and try again.' });
    }

    // 4. Content validation
    if (inputs.length > 500) {
      return res.status(400).json({ error: 'Prompt too long. Maximum 500 characters.' });
    }

    // 5. Call Hugging Face API
    const HF_TOKEN = process.env.HF_TOKEN;
    if (!HF_TOKEN) {
      return res.status(500).json({ error: 'Server configuration error' });
    }

    console.log('Calling Hugging Face API with prompt:', inputs.substring(0, 100) + '...');

    const response = await fetch(
      'https://api-inference.huggingface.co/models/nerijs/pixel-art-xl',
      {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${HF_TOKEN}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          inputs: inputs,
          parameters: {
            num_inference_steps: 20,
            guidance_scale: 7.5,
          },
          options: {
            use_cache: false,
            wait_for_model: true,
          },
        }),
      }
    );

    if (!response.ok) {
      const errorText = await response.text();
      console.error('Hugging Face API error:', response.status, errorText);
      
      let errorMessage = `Generation failed: ${response.statusText}`;
      if (response.status === 503) {
        errorMessage = 'Model is loading. Please try again in 30 seconds.';
      } else if (response.status === 429) {
        errorMessage = 'Rate limit exceeded. Please try again later.';
      }
      
      return res.status(500).json({ 
        error: errorMessage,
        details: process.env.NODE_ENV === 'development' ? errorText : undefined
      });
    }

    // 6. Convert image to base64
    const imageBuffer = await response.arrayBuffer();
    const base64Image = Buffer.from(imageBuffer).toString('base64');

    console.log('Successfully generated image, size:', base64Image.length, 'bytes');

    res.status(200).json({
      image: base64Image,
      prompt: inputs,
      timestamp: new Date().toISOString()
    });

  } catch (error) {
    console.error('Server error:', error);
    res.status(500).json({ 
      error: 'Internal server error',
      details: process.env.NODE_ENV === 'development' ? error.message : undefined
    });
  }
}