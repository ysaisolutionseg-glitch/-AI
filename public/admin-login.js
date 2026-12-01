document.getElementById("ysa-login-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.target;
  const password = document.getElementById("ysa-login-password").value;
  const errorBox = document.getElementById("ysa-login-error");
  errorBox.hidden = true;
  try {
    const res = await fetch("/api/admin/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password }),
      credentials: "include",
    });
    if (res.ok) {
      window.location.href = "/admin.html";
      return;
    }
    errorBox.hidden = false;
  } catch (e) {
    errorBox.hidden = false;
  }
});
