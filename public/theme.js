try { if (localStorage.getItem('q.theme') === 'light') document.documentElement.dataset.theme = 'light' } catch (e) { /* storage blocked: dark theme */ }
