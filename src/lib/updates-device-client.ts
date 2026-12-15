export async function clearUpdatesDevices() {
 const enrolled = localStorage.getItem("albarque-updates-device");
 if (!enrolled) return;
 const response=await fetch("/api/manager/updates/devices",{method:"DELETE",headers:{"content-type":"application/json"},body:JSON.stringify({all:true}),signal:AbortSignal.timeout(5_000)});
 if(!response.ok)throw new Error("Could not revoke notification devices.");
 if("serviceWorker" in navigator) {
  const registration=await navigator.serviceWorker.getRegistration("/");
  await (await registration?.pushManager.getSubscription())?.unsubscribe();
 }
 localStorage.removeItem("albarque-updates-device");
}
