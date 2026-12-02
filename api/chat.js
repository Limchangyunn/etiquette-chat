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
    const candidateModels = ['gemini-3-flash-preview', 'gemini-flash-latest', 'gemini-3-flash'];

    let lastStatus = 404;
    let lastData = { error: 'No available model found' };

    for (const model of candidateModels) {
      const response = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: payload,
        }
      );
      const data = await response.json();
      if (response.status !== 404) {
        return res.status(response.status).json(data);
      }
      lastStatus = response.status;
      lastData = data;
    }

    // 후보 모델이 모두 404일 경우 사용 가능한 flash 모델 자동 조회
    const listRes = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models?key=${apiKey}`
    );
    const listData = await listRes.json();
    const availableModel = (listData.models || []).find(
      (m) =>
        m.supportedGenerationMethods &&
        m.supportedGenerationMethods.includes('generateContent') &&
        m.name.toLowerCase().includes('flash')
    );

    if (availableModel) {
      const modelPath = availableModel.name.startsWith('models/')
        ? availableModel.name
        : `models/${availableModel.name}`;
      const retryRes = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/${modelPath}:generateContent?key=${apiKey}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: payload,
        }
      );
      const retryData = await retryRes.json();
      return res.status(retryRes.status).json(retryData);
    }

    return res.status(lastStatus).json(lastData);
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
};
