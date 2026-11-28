/* Detecta celular antes da primeira pintura e liga o layout de aplicativo */
(function () {
  var mq = window.matchMedia;
  function f() {
    var menor = Math.min(screen.width || 9999, screen.height || 9999);
    var celular = mq('(max-width: 760px)').matches || (mq('(pointer: coarse)').matches && menor <= 600);
    document.documentElement.classList.toggle('m', celular);
  }
  f();
  window.addEventListener('resize', f);
  window.addEventListener('orientationchange', f);
})();
