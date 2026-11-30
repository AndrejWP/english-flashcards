const nicknameDomain = "@english-flashcards.invalid";

export async function nicknameLogin(value) {
  const nickname = value.normalize("NFKC").trim().replace(/\s+/gu, " ");
  if (!nickname || Array.from(nickname).length > 32 || /\p{Cc}/u.test(nickname)) {
    const error = new Error("Invalid nickname");
    error.code = "app/invalid-nickname";
    throw error;
  }

  // Firebase's password provider requires an address. This one cannot receive mail.
  const bytes = new TextEncoder().encode(nickname.toLowerCase());
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  const key = Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return { nickname, email: key + nicknameDomain };
}

export function isNicknameAccount(user) {
  return Boolean(user?.email?.endsWith(nicknameDomain));
}
