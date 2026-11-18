const accountStatus = document.getElementById('accountStatus');
const unauthenticated = document.getElementById('not-authenticated');
const userProfile = document.getElementById("user-profile");
const logoutButton = document.getElementById("logoutButton");

let userProfileUsername = document.getElementById("user-profile--username");
let userProfileEmail = document.getElementById("user-profile--email");
let userProfileUnverified = document.getElementById("user-profile--unverified");

let accountUsername;

function updateAccountUsername(username) {
    if (accountUsername === username) return;
    accountUsername = username;
    window.dispatchEvent(new Event('accountchange'));
}

async function refreshAccount() {
    try {
        const response = await fetch('/api/auth/me');
        if (response.status === 401) {
            accountStatus.textContent = 'Sign in for server features. Local playback is available.';
            userProfile.hidden = true;
            unauthenticated.hidden = false;
            updateAccountUsername(null);
            return;
        }
        if (!response.ok) throw new Error();
        const account = await response.json();
        accountStatus.textContent = `Signed in as ${account.username}`;
        userProfileUsername.textContent = account.username;
        userProfileEmail.textContent = account.email;

        userProfileUnverified.hidden = account.verified;
        userProfile.hidden = false;
        unauthenticated.hidden = true;
        updateAccountUsername(account.username);
    } catch (error) {
        console.log(error);
        accountStatus.textContent = 'Account status unavailable. Local playback is available.';
        updateAccountUsername(null);
    }
}

logoutButton.addEventListener('click', async () => {
    logoutButton.disabled = true;
    try {
        const headers = await csrfHeaders();
        const response = await fetch('/logout', {method: 'POST', headers});
        checkAuthentication(response);
        if (!response.ok) throw new Error('Sign out failed. Try again.');
        await refreshAccount();
    } catch (error) {
        accountStatus.textContent = error.message;
    } finally {
        logoutButton.disabled = false;
    }
});

window.addEventListener('focus', refreshAccount);
refreshAccount();
