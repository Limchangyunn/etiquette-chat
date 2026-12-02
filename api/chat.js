let cachedModels = null;

async function getFlashModels(apiKey) {
  if (cachedModels && cachedModels.length > 0) return cachedModels;

  const fallback = [
    'models/gemini-flash-lite-latest',
    'models/gemini-flash-latest',
    'models/gemini-3-flash-preview',
  ];

  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models?key=${apiKey}`
    );
    if (!res.ok) return fallback;

    const data = await res.json();
    const excluded = ['image', 'tts', 'audio', 'live', 'robotics', 'computer', 'embedding', 'thinking'];

    const models = (data.models || [])
      .filter((m) => {
        const name = (m.name || '').toLowerCase();
        const methods = m.supportedGenerationMethods || [];
        return (
          methods.includes('generateContent') &&
          name.includes('flash') &&
          !excluded.some((word) => name.includes(word))
        );
      })
      .map((m) => m.name);

    const score = (name) => {
      const n = name.toLowerCase();
      let s = 0;
      if (n.includes('lite')) s += 30;
      if (!n.includes('preview') && !n.includes('exp')) s += 20;
      if (n.includes('latest')) s += 15;
      if (n.includes('3.') || n.includes('3-')) s += 10;
      else if (n.includes('2.5')) s += 8;
      return s;
    };

    models.sort((a, b) => score(b) - score(a));
    cachedModels = models.length > 0 ? models : fallback;
    return cachedModels;
  } catch {
    return fallback;
  }
}

async function fetchWithTimeout(url, options, timeoutMs = 8000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return res.status(500).json({ error: 'GEMINI_API_KEY is not configured' });
  }

  try {
    const payload = typeof req.body === 'string' ? req.body : JSON.stringify(req.body);
    const models = await getFlashModels(apiKey);

    let lastStatus = 503;
    let lastData = { error: 'All models are currently busy' };

    for (const modelPath of models.slice(0, 5)) {
      const normalized = modelPath.startsWith('models/') ? modelPath : `models/${modelPath}`;
      try {
        const response = await fetchWithTimeout(
          `https://generativelanguage.googleapis.com/v1beta/${normalized}:generateContent?key=${apiKey}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: payload,
          },
          8000
        );

        const text = await response.text();
        let data;
        try {
          data = JSON.parse(text);
        } catch {
          data = { error: text };
        }

        if (response.ok) {
          return res.status(200).json(data);
        }

        lastStatus = response.status;
        lastData = data;

        // 404, 429, 500, 503이면 바로 다음 빠른 모델로 전환
        if (![404, 429, 500, 503].includes(response.status)) {
          return res.status(response.status).json(data);
        }
      } catch {
        // 8초 초과 시 다음 모델로 자동 전환
        lastStatus = 504;
        lastData = { error: 'Timeout, switching model' };
      }
    }

    return res.status(lastStatus).json(lastData);
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
};
