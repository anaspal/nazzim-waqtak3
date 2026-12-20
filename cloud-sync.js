(function(){
  const cfg=window.NAZZIM_FIREBASE_CONFIG||{};
  const ok=!!(cfg.apiKey&&!/^YOUR_/.test(cfg.apiKey)&&window.firebase);
  let auth,db,user=null;const subs=[];
  if(ok){firebase.initializeApp(cfg);auth=firebase.auth();db=firebase.firestore();
    auth.onAuthStateChanged(u=>{user=u;subs.slice().forEach(f=>f(u))})}
  window.CloudSync={configured:ok,
    get user(){return user},
    onUser(f){subs.push(f);f(user);return()=>{const i=subs.indexOf(f);if(i>-1)subs.splice(i,1)}},
    async signIn(){const p=new firebase.auth.GoogleAuthProvider();
      try{await auth.signInWithPopup(p)}
      catch(e){if(e.code==='auth/popup-blocked')return auth.signInWithRedirect(p);throw e}},
    signOut(){return auth.signOut()},
    async pull(){const s=await db.collection('users').doc(user.uid).get();return s.exists?s.data():null},
    async push(json){await db.collection('users').doc(user.uid).set({json,updatedAt:Date.now()})}
  };
})();
