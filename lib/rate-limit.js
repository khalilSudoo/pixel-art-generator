class RateLimit {
  constructor(options) {
    this.options = options;
    this.clients = new Map();
  }

  async check(res, limit, token) {
    const now = Date.now();
    const windowStart = now - this.options.interval;
    
    if (!this.clients.has(token)) {
      this.clients.set(token, []);
    }
    
    const requests = this.clients.get(token).filter(time => time > windowStart);
    this.clients.set(token, requests);
    
    if (requests.length >= limit) {
      res.setHeader('X-RateLimit-Limit', limit);
      res.setHeader('X-RateLimit-Remaining', 0);
      res.setHeader('X-RateLimit-Reset', new Date(now + this.options.interval).toISOString());
      throw new Error('Rate limit exceeded');
    }
    
    requests.push(now);
    res.setHeader('X-RateLimit-Limit', limit);
    res.setHeader('X-RateLimit-Remaining', Math.max(0, limit - requests.length));
    res.setHeader('X-RateLimit-Reset', new Date(now + this.options.interval).toISOString());
    
    // Clean up old entries
    if (this.clients.size > this.options.uniqueTokenPerInterval) {
      const oldest = now - this.options.interval * 2;
      for (const [key, value] of this.clients.entries()) {
        if (value.every(time => time < oldest)) {
          this.clients.delete(key);
        }
      }
    }
  }
}

export function rateLimit(options) {
  return new RateLimit(options);
}