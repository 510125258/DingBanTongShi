(() => {
  const apiMeta = document.querySelector('meta[name="dingbantongshi-api"]');
  const versionMeta = document.querySelector('meta[name="dingbantongshi-version"]');
  const apiUrl = (apiMeta?.getAttribute('content') || '').replace(/\/+$/, '');
  const version = versionMeta?.getAttribute('content') || 'unknown';

  function utmParams() {
    const params = new URLSearchParams(window.location.search);
    return {
      utmSource: params.get('utm_source') || '',
      utmMedium: params.get('utm_medium') || '',
      utmCampaign: params.get('utm_campaign') || '',
    };
  }

  function post(path, body, options = {}) {
    if (!apiUrl) {
      return Promise.reject(new Error('API endpoint is not configured'));
    }
    return fetch(`${apiUrl}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      ...options,
    }).then(async (response) => {
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(data.error?.message || `请求失败（${response.status}）`);
      }
      return data;
    });
  }

  document.addEventListener('click', (event) => {
    const link = event.target.closest('a[data-download]');
    if (!link) {
      return;
    }
    const payload = {
      version,
      sourcePage: window.location.pathname,
      source: link.dataset.download || 'unknown',
      referrer: document.referrer || '',
      ...utmParams(),
    };
    try {
      void post('/v1/public/download-events', payload, { keepalive: true });
    } catch {
      // Analytics must never block the download.
    }
  });

  const form = document.querySelector('form[data-lead-form]');
  if (form) {
    const status = form.querySelector('[data-form-status]');
    const submit = form.querySelector('button[type="submit"]');
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const data = new FormData(form);
      const email = String(data.get('email') || '').trim();
      const name = String(data.get('name') || '').trim();
      if (!name || !email) {
        if (status) {
          status.textContent = '请填写称呼和邮箱。';
          status.className = 'form-status error';
        }
        return;
      }

      if (status) {
        status.textContent = '正在提交…';
        status.className = 'form-status';
      }
      if (submit) submit.disabled = true;

      try {
        await post('/v1/public/leads', {
          name,
          email,
          company: String(data.get('company') || '').trim(),
          message: String(data.get('message') || '').trim(),
          sourcePage: window.location.pathname,
          ...utmParams(),
        });
        form.reset();
        if (status) {
          status.textContent = '已收到，我们会尽快通过邮箱联系你。';
          status.className = 'form-status success';
        }
      } catch {
        if (status) {
          status.textContent =
            '提交失败。请稍后重试，或直接发邮件到 support@dingbantongshi.example。';
          status.className = 'form-status error';
        }
      } finally {
        if (submit) submit.disabled = false;
      }
    });
  }

  const downloadBox = document.querySelector('.download-box');
  if (downloadBox && !/Windows/i.test(navigator.userAgent)) {
    const hint = document.createElement('p');
    hint.className = 'muted';
    hint.textContent = '当前设备可能不是 Windows；顶班同事 v1 仅支持 Windows 10/11。';
    downloadBox.appendChild(hint);
  }
})();
