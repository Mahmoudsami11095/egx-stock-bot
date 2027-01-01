const http = require('http');
const zlib = require('zlib');

function fetchFromAzureVM(reqPath) {
  return new Promise((resolve) => {
    let completed = false;
    const finish = (val) => {
      if (!completed) {
        completed = true;
        clearTimeout(timer);
        resolve(val);
      }
    };

    const timer = setTimeout(() => {
      try { req.destroy(); } catch (e) {}
      finish(null);
    }, 12000);

    const req = http.get(`http://20.91.240.54:5000${reqPath}`, {
      headers: {
        'Accept-Encoding': 'gzip'
      }
    }, (res) => {
      if (res.statusCode !== 200) {
        res.resume();
        return finish(null);
      }
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        try {
          const rawBuf = Buffer.concat(chunks);
          const isGzip = String(res.headers['content-encoding'] || '').toLowerCase().includes('gzip');
          const body = (isGzip ? zlib.gunzipSync(rawBuf) : rawBuf).toString('utf-8');
          const data = JSON.parse(body);
          finish({
            data,
            dataTimestamp: res.headers['x-data-timestamp'] || null
          });
        } catch (e) {
          finish(null);
        }
      });
    });

    req.on('error', () => finish(null));
  });
}

module.exports = async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Expose-Headers', 'X-Served-By, X-Data-Timestamp');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  try {
    const query = req.query || {};
    const params = new URLSearchParams();
    params.set('source', query.source || 'tradingview');
    if (query.rss === 'true') params.set('rss', 'true');
    if (query.use_overrides === 'true') params.set('use_overrides', 'true');

    const azureResult = await fetchFromAzureVM(`/api/stocks?${params.toString()}`);
    if (azureResult && Array.isArray(azureResult.data) && azureResult.data.length > 0) {
      res.setHeader('X-Served-By', 'Azure-VM-Primary');
      if (azureResult.dataTimestamp) {
        res.setHeader('X-Data-Timestamp', azureResult.dataTimestamp);
      }
      res.setHeader('Cache-Control', 's-maxage=60, stale-while-revalidate=30');
      return res.status(200).json(azureResult.data);
    }
  } catch (err) {
    console.error('Azure proxy error:', err);
  }

  return res.status(200).json([]);
};