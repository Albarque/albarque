"use client";
import { smtpSenderReadiness } from "@/lib/smtp-sender-options";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { AccountActionsMenu } from "./AccountActionsMenu";
import { useLocale } from "next-intl";
import type { MailAccount } from "@/lib/email-accounts";
import type { MailSenderGroup } from "@/lib/email-senders";
import type { OutgoingMailSettings, SmtpIdentitySummary, SmtpProfileSummary } from "@/lib/mail-accounts-client";
import { useProductTransport } from "@/lib/product-transport/context";
type Translate = (en: string, zh: string, ja: string) => string;
type Change = (request: Record<string, unknown>, report?: (notice: string) => void) => Promise<{ id?: string } | undefined>;
type IdentitySeed = { accountId: string; email: string; displayName: string; existing?: SmtpIdentitySummary };
const emptyIdentity: IdentitySeed = { accountId: "", email: "", displayName: "" };
const buttonClass = "om-button om-button-secondary";
export function OutgoingMailSettingsPanel({ accounts }: { accounts: MailAccount[] }) {
  const locale = useLocale();
  const t = useCallback<Translate>((en, zh, ja) => locale === "ja" ? ja : locale.startsWith("zh") ? zh : en, [locale]);
  return <OutgoingSettings key={accounts.map(account => account.id).join(",")} accounts={accounts} t={t} />;
}
function OutgoingSettings({ accounts, t }: { accounts: MailAccount[]; t: Translate }) {
  const { mailAccounts: api } = useProductTransport();
  const [settings, setSettings] = useState<OutgoingMailSettings>();
  const [revision, setRevision] = useState(0);
  const [notice, setNotice] = useState("");
  const [loadFailed, setLoadFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);
  const [editing, setEditing] = useState<SmtpProfileSummary | "new" | null>(null);
  const [seed, setSeed] = useState<IdentitySeed | null>(null);
  const [confirming, setConfirming] = useState("");
  const [confirmationNotice, setConfirmationNotice] = useState("");
  const returnFocus = useRef<HTMLElement | null>(null);
  const editingOpen = Boolean(editing || seed || confirming);
  useEffect(() => {
    if (!editingOpen) { returnFocus.current?.focus(); returnFocus.current = null; }
  }, [editingOpen]);
  const [aliases, setAliases] = useState<MailSenderGroup[] | null>(null);
  const [aliasLoading, setAliasLoading] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    void api.outgoing.read(controller.signal).then(result => {
      if (controller.signal.aborted) return;
      if (!result.ok) throw new Error();
      setSettings(result.value);
      setLoadFailed(false);
    }).catch(() => { if (!controller.signal.aborted) setLoadFailed(true); });
    return () => controller.abort();
  }, [api, revision]);
  const change: Change = async (request, report = setNotice) => {
    if (submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setNotice("");
    report(request.action === "challenge"
      ? t("Sending confirmation code…", "正在发送确认码…", "確認コードを送信中…")
      : "");
    try {
      const result = await api.outgoing.change(request);
      if (!result.ok) throw new Error(result.error || t("Operation failed.", "操作失败。", "操作に失敗しました。"));
      setRevision(value => value + 1);
      if (request.action === "challenge") report(t("Check the sender inbox for the confirmation code.", "请查看发件地址的收件箱以获取确认码。", "差出人アドレスの受信箱で確認コードをご確認ください。"));
      else if (request.action === "verifySender") report(t("The SMTP server accepted the check. If it reaches a connected mailbox, open it under For Review and choose Confirm delivery.", "SMTP 服务器已接受测试邮件。若邮件送达已连接的邮箱，请在待审阅中打开邮件并选择确认送达。", "SMTP サーバーがテストメールを受理しました。接続済みメールボックスに届いたら、要確認からメールを開いて受信を確認してください。"));
      else report(t("Saved.", "已保存。", "保存しました。"));
      return result.value;
    } catch (error) {
      setRevision(value => value + 1);
      report(error instanceof Error ? error.message : t("Request failed.", "请求失败。", "要求に失敗しました。"));
    } finally { submitting.current = false; setBusy(false); }
  };
  async function discover() {
    setAliasLoading(true); setNotice("");
    try {
      const result = await api.senders();
      if (!result.ok) throw new Error();
      const groups = (result.value.groups ?? []).filter(group => accounts.some(account => account.id === group.accountId && account.transport === "gmail_api"));
      setAliases(groups);
      if (groups.some(group => group.error)) setNotice(t("Some Gmail aliases could not be loaded.", "部分 Gmail 别名加载失败。", "一部の Gmail エイリアスを読み込めませんでした。"));
    } catch { setNotice(t("Could not load Gmail aliases.", "无法加载 Gmail 别名。", "Gmail エイリアスを読み込めませんでした。")); }
    finally { setAliasLoading(false); }
  }
  const convertible = aliases?.flatMap(group => group.senders.filter(s => !s.isPrimary && !settings?.identities.some(i => i.account_id === group.accountId && i.email === s.email)).map(s => ({accountId:group.accountId, mailbox:group.accountEmail, email:s.email, displayName:s.displayName})));
  function startEditor(trigger: HTMLElement, next: () => void) {
    returnFocus.current = trigger.closest(".om-account-actions")?.querySelector("button") ?? trigger;
    setEditing(null); setSeed(null); setConfirming("");
    next();
  }
  function openConfirmation(trigger: HTMLElement, id: string) {
    startEditor(trigger, () => setConfirming(id));
    void change({action:"challenge",id}, setConfirmationNotice);
  }
  const verifyConnection = t("Verify connection", "验证连接", "接続を確認");
  const verifySender = t("Send SMTP verification email to this address","向此地址发送 SMTP 验证邮件","このアドレスに SMTP 確認メールを送信");
  const confirmAddress = t("Confirm address", "确认地址", "アドレスを確認");
  const enable = t("Enable","启用","有効にする");
  const disable = t("Disable","禁用","無効にする");
  const actions = (name: string) => t(name+" actions",name+" 操作",name+" の操作");
  const identityEditor = settings && seed
    ? <IdentityForm key={seed.accountId+seed.email} seed={seed} profiles={settings.profiles} accounts={accounts} change={change} t={t} close={()=>setSeed(null)}/>
    : null;
  return <div className="om-smtp-settings">
    {notice && <p role="status">{notice}</p>}
    {loadFailed && <div>
      <p role="alert">{t("Unable to load outgoing settings.", "无法加载发件设置。", "送信設定を読み込めませんでした。")}</p>
      <button type="button" className={buttonClass} onClick={() => { setLoadFailed(false); setRevision(value => value + 1); }}>{t("Refresh", "刷新", "更新")}</button>
    </div>}
    {!settings && !loadFailed && <p role="status">{t("Loading outgoing settings…","正在加载发件设置…","送信設定を読み込んでいます…")}</p>}
    {settings && <fieldset disabled={busy} className="om-smtp-fieldset">
      <section className="om-card" aria-labelledby="outgoing-smtp-heading">
        <header className="om-smtp-heading"><h3 id="outgoing-smtp-heading">{t("Outgoing servers (SMTP)", "发件服务器（SMTP）", "送信サーバー（SMTP）")}</h3>
          <button type="button" className={buttonClass} onClick={e=>startEditor(e.currentTarget,()=>setEditing("new"))}>{t("Add SMTP server", "添加 SMTP 服务器", "SMTP サーバーを追加")}</button>
        </header>
        {settings.profiles.length === 0 && !editing && <p className="om-hint">{t("Add a server to send from a custom address.", "添加服务器以使用自定义地址发件。", "独自のアドレスから送信するには、サーバーを追加してください。")}</p>}
        {settings.profiles.map(p=><article key={p.id} className="om-smtp-row">
          <div className="om-smtp-summary"><strong>{p.name}</strong><span>{p.hostname}:{p.port} · {p.port === 465 ? "SSL/TLS" : "STARTTLS"}</span>
            <span>{!p.enabled ? t("Disabled","已禁用","無効") : p.verified_at ? t("Authentication verified","认证已验证","認証済み") : t("Authentication unverified","认证未验证","認証未確認")}</span>
          </div>
          {p.enabled && !p.verified_at && <button type="button" className={buttonClass} onClick={()=>void change({action:"verifyProfile",id:p.id})}>{verifyConnection}</button>}
          <AccountActionsMenu label={actions(p.name)}>
            <button type="button" role="menuitem" className={buttonClass} onClick={e=>startEditor(e.currentTarget,()=>setEditing(p))}>{t("Edit server","编辑服务器","サーバーを編集")}</button>
            {p.enabled && p.verified_at && <button type="button" role="menuitem" className={buttonClass} onClick={()=>void change({action:"verifyProfile",id:p.id})}>{verifyConnection}</button>}
            <button type="button" role="menuitem" className={buttonClass} onClick={()=>void change({action:"toggleProfile",id:p.id,enabled:!p.enabled})}>{p.enabled ? disable : enable}</button>
            <button type="button" role="menuitem" className={buttonClass} disabled={settings.identities.some(i=>i.profile_id===p.id)} onClick={()=>{
              if(window.confirm(t("Delete this unused SMTP server?", "删除此未使用的服务器？", "未使用の送信サーバーを削除しますか？"))) void change({action:"deleteProfile",id:p.id});
            }}>{t("Delete unused server","删除未使用的服务器","未使用のサーバーを削除")}</button>
          </AccountActionsMenu>
        </article>)}
        {editing && <ProfileForm key={editing==="new" ? "new" : editing.id} profile={editing==="new" ? undefined : editing} t={t} change={change} close={()=>setEditing(null)} saved={()=>setEditing(null)} />}
      </section>
      <section className="om-card" aria-labelledby="sending-identities-heading">
        <header className="om-smtp-heading"><h3 id="sending-identities-heading">{t("Sending identities","发件身份","差出人")}</h3>
          <div className="om-smtp-buttons">
            {accounts.some(a=>a.transport==="gmail_api") && <button type="button" className="om-button om-button-quiet" disabled={aliasLoading} onClick={()=>void discover()}>{t("Find Gmail aliases","查找 Gmail 别名","Gmail エイリアスを検索")}</button>}
            <button type="button" className={buttonClass} onClick={e=>startEditor(e.currentTarget,()=>setSeed({...emptyIdentity}))}>{t("Add sending identity","添加发件身份","差出人を追加")}</button>
          </div>
        </header>
        {settings.identities.length === 0 && !seed && <p className="om-hint">{t("Add and verify each address you want to send from.", "添加并验证要用于发件的地址。", "送信に使うアドレスを追加し、確認してください。")}</p>}
        {seed && !seed.email && identityEditor}
        {settings.identities.map(i=>{
          const p=settings.profiles.find(profile=>profile.id===i.profile_id);
          const { status, accepted } = smtpSenderReadiness(i, p);
          const statusLabel = {
            server_disabled: t("Outgoing server disabled","发件服务器已禁用","送信サーバー無効"),
            server_unverified: t("Verify the server connection","请验证服务器连接","サーバー接続の確認が必要です"),
            address_unconfirmed: t("Address confirmation required","需要确认地址","アドレスの確認が必要です"),
            provider_pending: t("Provider acceptance pending","等待服务商接受测试","送信テスト未確認"),
            ready: t("Ready to send","可发送","送信可能"),
            disabled: t("Disabled","已禁用","無効"),
          }[status];
          const preferences = (enabled:boolean) => change({action:"preferences",id:i.id,enabled,preferred:i.preferred});
          return <article key={i.id} className="om-smtp-row">
            <div className="om-smtp-summary"><strong>{i.display_name}</strong><span>{i.email} · {p?.name}</span><span>{statusLabel}{i.preferred && status === "ready" ? " · "+t("Preferred","首选","優先") : ""}</span></div>
            {status === "address_unconfirmed"
              ? <button type="button" className={buttonClass+" om-smtp-confirm-trigger"} hidden={confirming===i.id} onClick={e=>openConfirmation(e.currentTarget,i.id)}>{confirmAddress}</button>
              : status === "provider_pending" ? <button type="button" className={buttonClass} onClick={()=>void change({action:"verifySender",id:i.id})}>{verifySender}</button>
              : status === "disabled" && <button type="button" className={buttonClass} onClick={()=>void preferences(true)}>{enable}</button>}
            <AccountActionsMenu label={actions(i.email)}>
              {accepted && i.ownership_verified_at && <p className="om-smtp-verified" role="presentation">{t("Address confirmed · Provider accepted sender check","地址已确认 · 服务商已接受发件测试","アドレス確認済み · 送信テストをサーバーが受理")}</p>}
              <button type="button" role="menuitem" className={buttonClass} onClick={e=>startEditor(e.currentTarget,()=>setSeed({accountId:i.account_id ?? "",email:i.email,displayName:i.display_name,existing:i}))}>{t("Edit identity","编辑身份","差出人を編集")}</button>
              {accepted && p?.enabled && <button type="button" role="menuitem" className={buttonClass} onClick={()=>void change({action:"verifySender",id:i.id})}>{verifySender}</button>}
              {i.enabled && <button type="button" role="menuitem" className={buttonClass} onClick={()=>void preferences(false)}>{disable}</button>}
              <button type="button" role="menuitem" className={buttonClass} onClick={()=>{
                if(window.confirm(t("Delete this sender identity? Identities referenced by drafts or sent history must be retained.","删除此发件身份？草稿或发件历史所引用的身份需保留。","この差出人を削除しますか？下書きや送信履歴に使用されている差出人は保持されます。"))) void change({action:"deleteIdentity",id:i.id});
              }}>{t("Delete identity","删除身份","差出人を削除")}</button>
            </AccountActionsMenu>
            {seed?.existing?.id===i.id && identityEditor}
            {confirming===i.id && <div className="om-smtp-confirmation">
              <ConfirmationForm id={i.id} t={t} busy={busy} notice={confirmationNotice}
                change={request=>change(request,setConfirmationNotice)} close={()=>setConfirming("")}/>
            </div>}
          </article>;
        })}
        {convertible?.length===0 && <p>{t("No additional Gmail aliases found.","没有找到其他 Gmail 别名。","追加できる Gmail エイリアスがありません。")}</p>}
        {convertible?.map(alias=>{
          const active = !seed?.existing && seed?.accountId === alias.accountId && seed.email === alias.email;
          return <div className="om-smtp-row om-smtp-alias-row" key={alias.accountId+alias.email}>
            <div className="om-smtp-summary"><strong>{alias.email}</strong><span>{alias.mailbox}</span></div>
            <button type="button" className={buttonClass} aria-expanded={active} onClick={e=>startEditor(e.currentTarget,()=>setSeed(alias))}>{t("Configure independent SMTP","配置独立 SMTP","独立 SMTP を設定")}</button>
            {active && identityEditor}
          </div>;
        })}
      </section>
    </fieldset>}
  </div>;
}
function ConfirmationForm({id,t,busy,notice,change,close}:{
  id:string;t:Translate;busy:boolean;notice:string;change:Change;close:()=>void;
}) {
  const code = useRef<HTMLInputElement>(null);
  useEffect(()=>{ if(!busy) code.current?.focus(); },[busy]);
  return <form className="om-mail-connect-form om-smtp-form" onSubmit={async e=>{
    e.preventDefault();
    if(await change({action:"confirm",id,code:code.current?.value})) close();
  }}>
    <p role="status">{notice}</p>
    <label>{t("Confirmation code","确认码","確認コード")}<input className="om-input" ref={code} name="code" autoComplete="one-time-code" required /></label>
    <div className="om-actions-row"><button type="submit" className="om-button om-button-primary">{t("Confirm code","确认验证码","コードを確認")}</button><button type="button" className={buttonClass} onClick={close}>{t("Cancel","取消","キャンセル")}</button></div>
    <button type="button" className="om-button om-button-quiet" onClick={()=>void change({action:"challenge",id})}>{t("Send code again","重新发送确认码","確認コードを再送")}</button>
  </form>;
}
function ProfileForm({profile, t, change, saved, close}:{profile?:SmtpProfileSummary; t:Translate; change:Change; saved:(id:string,name:string)=>void;close:()=>void}) {
  const name = useRef<HTMLInputElement>(null);
  useEffect(()=>{ name.current?.focus(); },[]);
  const [provider, setProvider] = useState("custom");
  const custom = useRef({ hostname: profile?.hostname ?? "", port: String(profile?.port ?? 465), username: "" });
  const preset = provider === "resend";
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form=e.currentTarget;
    const result=await change({action:"saveProfile",id:profile?.id,enabled:profile?.enabled ?? true,...Object.fromEntries(new FormData(form))});
    if (result?.id) saved(result.id, name.current?.value.trim() ?? "");
  }
  const connectionFields = <div className="om-smtp-fields" key={provider}>
      <label>{t("SMTP hostname","SMTP 主机名","SMTP ホスト名")}<input className="om-input" name="hostname" required defaultValue={preset?"smtp.resend.com":custom.current.hostname}/></label>
      <label>{t("Encryption and port","加密方式和端口","暗号化とポート")}<select className="om-select" name="port" defaultValue={preset?465:custom.current.port}><option value="465">SSL/TLS · 465</option><option value="587">STARTTLS · 587</option></select></label>
      <label>{t("SMTP username","SMTP 用户名","SMTP ユーザー名")}<input className="om-input" name="username" autoComplete="off" required defaultValue={preset?"resend":custom.current.username}/></label>
    </div>;
  return <form className="om-mail-connect-form om-smtp-form" onSubmit={submit}>
    <label>{t("Profile name","配置名称","設定名")}<input className="om-input" ref={name} name="name" required maxLength={120} defaultValue={profile?.name}/></label>
    <label>{t("Provider","服务商","プロバイダー")}
      <select className="om-select" value={provider} onChange={event=>{
        if (!preset) {
          const fields = new FormData(event.currentTarget.form!);
          custom.current = { hostname: String(fields.get("hostname")), port: String(fields.get("port")), username: String(fields.get("username")) };
        }
        setProvider(event.currentTarget.value);
      }}>
        <option value="custom">{t("Custom SMTP","自定义 SMTP","カスタム SMTP")}</option>
        <option value="resend">{t("Resend (preset)","Resend（预设）","Resend（プリセット）")}</option>
      </select>
    </label>
    {!preset && connectionFields}
    <label>{preset ? t("API key","API 密钥","API キー") : t("SMTP password or API key","SMTP 密码或 API 密钥","SMTP パスワードまたは API キー")}<input className="om-input" key={provider} name="password" type="password" required maxLength={4096} autoComplete="new-password"/></label>
    {preset && <details className="om-smtp-advanced">
      <summary>{t("Advanced","高级设置","詳細設定")}</summary>
      {connectionFields}
    </details>}
    {profile && <p>{t("Re-enter credentials for this configuration, then verify the connection and sender again.","请重新输入凭据，然后重新验证连接和发件身份。","認証情報を再入力し、接続と差出人を再確認してください。")}</p>}
    <div className="om-actions-row"><button type="submit" className="om-button om-button-primary">{t("Save server","保存服务器","サーバーを保存")}</button><button type="button" className={buttonClass} onClick={close}>{t("Cancel","取消","キャンセル")}</button></div>
  </form>;
}
function IdentityForm({seed,profiles,accounts,t,change,close}:{seed:IdentitySeed;profiles:SmtpProfileSummary[];accounts:MailAccount[];t:Translate;change:Change;close:()=>void}) {
  const [creatingRelay,setCreatingRelay] = useState(false);
  const [chosen,setChosen] = useState(seed.existing?.profile_id ?? "");
  const [created,setCreated] = useState<{id:string;name:string}>();
  const display = useRef<HTMLInputElement>(null);
  const relay = useRef<HTMLSelectElement>(null);
  const addRelay = useRef<HTMLButtonElement>(null);
  const restoreTo = useRef<"relay" | "button" | null>(null);
  useEffect(()=>{ display.current?.focus(); },[]);
  useEffect(()=>{
    if (creatingRelay || !restoreTo.current) return;
    (restoreTo.current==="relay" ? relay.current : addRelay.current)?.focus();
    restoreTo.current=null;
  },[creatingRelay]);
  async function submit(e:FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fields=new FormData(e.currentTarget);
    const common = {displayName:fields.get("displayName"),replyTo:fields.get("replyTo"),signature:fields.get("signature"),profileId:fields.get("profileId"),preferred:fields.has("preferred")};
    const request = seed.existing ? {action:"editIdentity",id:seed.existing.id,...common} : {action:"createIdentity",email:fields.get("email"),accountId:fields.get("accountId"),...common};
    if (await change(request)) close();
  }
  return <div className="om-smtp-editor">
    <div hidden={creatingRelay}><form className="om-mail-connect-form om-smtp-form om-smtp-identity-form" onSubmit={submit}>
    <h4>{seed.existing ? t("Edit sending identity","编辑发件身份","差出人を編集") : t("Set up a sending identity","设置发件身份","差出人を設定")}</h4>
    <div className="om-smtp-identity-fields">
    <label>{t("Display name","显示名称","表示名")}<input className="om-input" ref={display} name="displayName" required maxLength={200} defaultValue={seed.displayName}/></label>
    <label>{t("Sender address","发件地址","差出人アドレス")}<input className="om-input" name="email" type="email" required readOnly={Boolean(seed.existing)} defaultValue={seed.email}/></label>
    <label>{t("Incoming mailbox","收件邮箱","受信メールボックス")}<select className="om-select" name="accountId" disabled={Boolean(seed.existing)} defaultValue={seed.accountId}><option value="">{t("No associated mailbox","不关联邮箱","関連付けなし")}</option>{accounts.filter(a=>a.status==="connected").map(a=><option key={a.id} value={a.id}>{a.email}</option>)}</select></label>
    <label>{t("Outgoing SMTP server","发件 SMTP 服务器","送信 SMTP サーバー")}<select className="om-select" ref={relay} name="profileId" required value={chosen} onChange={e=>setChosen(e.target.value)}><option value="">{t("Choose server","选择服务器","サーバーを選択")}</option>{profiles.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}{created && !profiles.some(p=>p.id===created.id) && <option value={created.id}>{created.name}</option>}</select></label>
    </div>
    <button type="button" className={profiles.length ? "om-button om-button-quiet" : buttonClass} ref={addRelay} onClick={()=>setCreatingRelay(true)}>{t("Create a server profile","新建服务器配置","サーバー設定を作成")}</button>
    <details className="om-smtp-advanced" open={Boolean(seed.existing?.reply_to || seed.existing?.signature)}>
    <summary>{t("Reply-To and signature","回复地址和签名","返信先と署名")}</summary>
    <div className="om-smtp-fields">
    <label>{t("Reply-To (optional)","回复地址（可选）","返信先（任意）")}<input className="om-input" name="replyTo" type="email" onInvalid={e=>{ const details=e.currentTarget.closest("details"); if(details) details.open=true; }} defaultValue={seed.existing?.reply_to ?? ""}/></label>
    <label>{t("Signature (optional)","签名（可选）","署名（任意）")}<textarea className="om-textarea" name="signature" maxLength={80} defaultValue={seed.existing?.signature ?? ""}/></label>
    </div>
    </details>
    <label className="om-mailbox-action-toggle"><input type="checkbox" name="preferred" defaultChecked={seed.existing?.preferred ?? Boolean(seed.email)}/>{t("Prefer independent SMTP for this address","此地址优先使用独立 SMTP","このアドレスでは独立 SMTP を優先")}</label>
    {seed.existing && <p>{t("After changing the outgoing server, verify the sender with the new provider.","更改发件服务器后，请使用新服务商重新验证发件身份。","送信サーバーの変更後、新しいプロバイダーで差出人を再確認してください。")}</p>}
    <div className="om-actions-row"><button type="submit" className="om-button om-button-primary">{t("Save identity","保存身份","差出人を保存")}</button><button type="button" className={buttonClass} onClick={close}>{t("Cancel","取消","キャンセル")}</button></div>
    </form></div>
    {creatingRelay && <ProfileForm t={t} change={change} close={()=>{
      restoreTo.current="button";
      setCreatingRelay(false);
    }} saved={(id,name)=>{
      setCreated({id,name});
      setChosen(id);
      restoreTo.current="relay";
      setCreatingRelay(false);
    }}/>}
  </div>;
}
