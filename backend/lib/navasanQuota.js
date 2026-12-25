const fs = require("node:fs");
const hash = s => require("node:crypto").createHash("sha256").update(s).digest("hex");
const hour = 3600000;
function createQuota(http, file, now = Date.now, log = console.info) {
    const cache = new Map(), pending = new Map();
    const ledger = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : {};
    function save() {
        fs.writeFileSync(file + ".tmp", JSON.stringify(ledger), {mode: 0o600});
        fs.renameSync(file + ".tmp", file);
    }
    async function request(url, timeout, source, id) {
        const u = new URL(url), key = u.searchParams.get("api_key");
        const endpoint = u.pathname.split("/")[1];
        const latest = endpoint === "latest";
        if (!key || !["latest","usage","ohlcSearch"].includes(endpoint)) throw Error("Invalid Navasan request");
        const t = now();
        for (const [k,v] of Object.entries(ledger)) {
            v.calls = v.calls.filter(c => c.time > t - hour);
            if (!v.calls.length && v.until <= t) delete ledger[k];
        }
        const bucket = ledger[hash(key)] ||= {calls:[], until:0};
        const calls = bucket.calls;
        if (t < bucket.until || calls.length >= 30 || (!latest && calls.filter(c => !c.latest).length >= 10) ||
            (latest && calls.some(c => c.latest && c.time > t - 180000))) return {status:429, data:{}, local:true};
        calls.push({time:t,latest});
        save();
        log("Navasan outbound", {source, endpoint, time:new Date(t).toISOString(), hourly:calls.length});
        let result;
        try {
            const r = await http.get(url, {timeout,validateStatus:()=>true});
            result = {status:r.status,data:r.data,at:t};
            if (r.status === 429) {
                const retry = r.headers?.["retry-after"];
                const end = Number.isFinite(Number(retry)) ? now()+Number(retry)*1000 : Date.parse(retry);
                bucket.until = Math.max(bucket.until, now()+hour, end || 0);
            }
        } catch { result = {status:503,data:{}}; }
        const {status} = result;
        log("Navasan result", {source,endpoint,status});
        if (status >= 200 && status < 300) {
            if (cache.size >= 128) cache.delete(cache.keys().next().value);
            cache.set(id,{result,until:t+(latest ? 180000 : endpoint === "usage" ? 900000 : hour)});
        } else {
            if ([401,403].includes(status) || status >= 500) bucket.until = Math.max(bucket.until,now()+180000);
            save();
        }
        return result;
    }
    return async function get(url, opts = {}, source = "settings") {
        const id = hash(url), hit = cache.get(id);
        if (hit && hit.until > now()) return structuredClone(hit.result);
        if (!pending.has(id)) pending.set(id,request(url,opts.timeout,source,id).finally(()=>pending.delete(id)));
        const result = await pending.get(id);
        if ((result.status < 200 || result.status >= 300) && !opts.validateStatus?.(result.status)) {
            throw Object.assign(Error((result.local ? "Local cooldown " : "Provider status ") + result.status),{response:{status:result.status}});
        }
        return structuredClone(result);
    };
}
let shared;
exports.createQuota = createQuota;
exports.get = (...args) => (shared ||= createQuota(require("axios"),__dirname+"/../logs/navasan-quota.json"))(...args);
