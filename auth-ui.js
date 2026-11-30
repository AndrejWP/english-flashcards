import { connectCloud } from "./cloud.js?v=3";
import { firebaseConfig } from "./firebase-config.js";
import { isNicknameAccount } from "./nickname.js";
import { get, status } from "./ui.js";

function authError(error, legacy, fallback) {
  const invalid = legacy ? "Проверь почту и пароль." : "Проверь ник и пароль.";
  const messages = {
    "app/invalid-nickname": "Введи ник длиной от 1 до 32 символов.",
    "auth/email-already-in-use": "Этот ник уже занят. Если он твой, нажми «Войти».",
    "auth/weak-password": "В пароле должно быть хотя бы шесть символов.",
    "auth/invalid-email": "Проверь адрес почты.",
    "auth/invalid-credential": invalid,
    "auth/wrong-password": invalid,
    "auth/user-not-found": invalid,
    "auth/too-many-requests": "Слишком много попыток. Попробуй позже.",
  };
  return messages[error.code] ?? fallback ?? "Сервис входа недоступен. Попробуй ещё раз.";
}

export function wireAuth({ onAccount, onDemo, session, render }) {
  const form = get("auth-form");
  const migrate = get("migration-form");
  let cloud = null;
  let legacy = false;

  function setLegacyMode(enabled) {
    legacy = enabled;
    get("nickname-field").hidden = enabled;
    get("nickname").disabled = enabled;
    get("legacy-email-field").hidden = !enabled;
    get("email").disabled = !enabled;
    get("register-profile").hidden = enabled;
    get("reset-password").hidden = !enabled;
    get("legacy-toggle").textContent = enabled ? "Вернуться ко входу по нику" : "Войти в старый профиль";
    get("password").value = "";
    status("auth-status", "");
  }

  async function signOut() {
    if (!session()) return;
    try {
      if (session().account) await cloud.signOut();
      else onAccount(null, cloud);
      setLegacyMode(false);
    } catch {
      status("sync-status", "Не удалось выйти. Попробуй ещё раз.");
    }
  }

  get("demo").addEventListener("click", onDemo);
  get("sign-out").addEventListener("click", signOut);
  get("mobile-sign-out").addEventListener("click", signOut);
  get("legacy-toggle").addEventListener("click", () => {
    setLegacyMode(!legacy);
    get(legacy ? "email" : "nickname").focus();
  });
  form.addEventListener("submit", async event => {
    event.preventDefault();
    const password = get("password").value;
    const nickname = get("nickname").value;
    const buttons = form.querySelectorAll("button");
    for (const button of buttons) button.disabled = true;
    status("auth-status", "");
    try {
      if (legacy) await cloud.signIn(get("email").value.trim(), password);
      else if (event.submitter?.id === "register-profile") {
        const account = await cloud.registerNickname(nickname, password);
        if (session()?.account?.uid === account.uid) {
          session().account = account;
          render();
        }
      } else await cloud.signInNickname(nickname, password);
      get("password").value = "";
    } catch (error) {
      status("auth-status", authError(error, legacy));
    } finally {
      for (const button of buttons) button.disabled = false;
    }
  });

  get("reset-password").addEventListener("click", async () => {
    const email = get("email");
    if (!email.reportValidity()) return;
    try {
      await cloud.resetPassword(email.value.trim());
      status("auth-status", "Если профиль существует, письмо для сброса пароля придёт на эту почту.");
    } catch (error) {
      status("auth-status", authError(error, true));
    }
  });

  migrate.addEventListener("submit", async event => {
    event.preventDefault();
    const active = session();
    if (!active?.ready || !active.account || isNicknameAccount(active.account) || active.migrating) return;
    active.migrating = true;
    get("migration-submit").disabled = true;
    render();
    status("migration-status", "Переношу карточки и прогресс…");
    try {
      await cloud.migrateLegacy(active.account.uid, get("migration-nickname").value, get("migration-password").value);
    } catch (error) {
      if (session() === active) status("migration-status", authError(error, false, "Перенос прервался. Попробуй те же ник и пароль ещё раз."));
    } finally {
      active.migrating = false;
      get("migration-submit").disabled = false;
      render();
    }
  });

  async function start() {
    status("auth-status", "Подключаю вход в профиль…");
    try {
      cloud = await connectCloud(firebaseConfig);
      cloud.watchAuth(account => {
        if (account || session()?.account) onAccount(account, cloud);
        form.hidden = false;
        status("auth-status", "");
      }, () => status("auth-status", "Сервис входа недоступен."));
    } catch {
      status("auth-status", "Сервис входа не загрузился. Обнови страницу.");
    }
  }
  start();
}
