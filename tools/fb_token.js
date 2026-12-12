// Prints a short-lived Google access token from the Firebase CLI login on this machine (used by keepsake.py). No secrets live in this file.
const L='/home/box/.local/lib/node_modules/firebase-tools/lib/';
const {configstore}=require(L+'configstore');const auth=require(L+'auth');const scopes=require(L+'scopes');
(async()=>{const t=configstore.get('tokens');const u=configstore.get('user');
const r=await auth.getAccessToken(t.refresh_token,[scopes.CLOUD_PLATFORM]);process.stdout.write(r.access_token);})().catch(e=>{console.error(e.message);process.exit(1)});
