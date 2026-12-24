const form = document.getElementById('signup');
form?.addEventListener('submit', async e => {
  e.preventDefault();
  const btn = form.querySelector('button');
  const error = form.querySelector('.error');
  error.hidden = true;
  btn.disabled = true;
  try {
    const r = await fetch('/api/stripe/register-and-checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...Object.fromEntries(new FormData(form)), plan: 'fidelite', brand: 'loyalty', card: keptCard }),
    });
    const d = await r.json();
    if (d.success && d.data.url) return location.assign(d.data.url);
    error.textContent = d.error || "Le paiement n'est pas disponible pour le moment. Écrivez-nous à info@osmodigital.ch.";
  } catch {
    error.textContent = 'Connexion impossible. Vérifiez votre réseau et réessayez.';
  }
  error.hidden = false;
  btn.disabled = false;
});
