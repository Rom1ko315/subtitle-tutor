document.getElementById('go').addEventListener('click', async () => {
  const out = document.getElementById('out');
  try {
    const s = await navigator.mediaDevices.getUserMedia({ audio: true });
    s.getTracks().forEach((t) => t.stop());
    out.className = 'ok';
    out.textContent = 'Готово! Можно закрыть вкладку и говорить в боковой панели. / Done! You can close this tab.';
    setTimeout(() => window.close(), 2500);
  } catch (e) {
    out.className = 'bad';
    out.textContent = 'Доступ не выдан: ' + e.message + '. Проверьте значок камеры/микрофона в адресной строке и настройки Windows → Конфиденциальность → Микрофон.';
  }
});
