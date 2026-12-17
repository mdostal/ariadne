// Chart tooltips (from the story page). The fold and the theme button come from the site scripts.
(function(){const t=document.getElementById('tip');document.querySelectorAll('svg.chart .hit').forEach(h=>{const s=h.getAttribute('data-tip');h.querySelector('title')?.remove();
h.addEventListener('mousemove',e=>{t.textContent=s;t.style.display='block';t.style.left=(e.clientX+12)+'px';t.style.top=(e.clientY+12)+'px'});h.addEventListener('mouseleave',()=>{t.style.display='none'})})})();
