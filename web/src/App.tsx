import React, { useEffect, useRef, useState } from "react";

type Diet = "veg" | "jain" | "eggetarian" | "nonveg";

interface UserProfile {
  id: string;
  email: string;
  name: string;
  diet: Diet;
  allergens: string[];
  city: string;
  address: string;
  default_budget: number;
}

interface ToolTrace {
  tool: string;
  args?: any;
  result?: any;
  duration_ms?: number;
  status: "running" | "done";
}

interface ChatMsg {
  role: "user" | "assistant";
  content: string;
  traces?: ToolTrace[];
}

const CITIES = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"];
const ALLERGEN_OPTIONS = [
  "peanut",
  "tree_nut",
  "dairy",
  "gluten",
  "soy",
  "egg",
  "shellfish",
];
const ORDER_STEPS = [
  "PLACED",
  "ACCEPTED",
  "PREPARING",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
];

export default function App() {
  const [token, setToken] = useState<string>(
    () => localStorage.getItem("twiggy_token") || "",
  );
  const [user, setUser] = useState<UserProfile | null>(null);

  const [authMode, setAuthMode] = useState<"login" | "signup">("signup");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("Yogesh");
  const [diet, setDiet] = useState<Diet>("veg");
  const [allergens, setAllergens] = useState<string[]>(["peanut"]);
  const [city, setCity] = useState("Bengaluru");
  const [address, setAddress] = useState("Indiranagar 100ft Rd, Bengaluru");
  const [budget, setBudget] = useState(500);
  const [authError, setAuthError] = useState("");

  const [pending, setPending] = useState<{ id: string; high: boolean } | null>(
    null,
  );
  const busy = useRef(false);
  const [messages, setMessages] = useState<ChatMsg[]>([]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [cart, setCart] = useState<any>({
    items: [],
    total: 0,
    eta_minutes: 0,
  });
  const [orders, setOrders] = useState<any[]>([]);
  const [voiceEnabled, setVoiceEnabled] = useState(false);
  const [listening, setListening] = useState(false);
  const chatEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  useEffect(() => {
    if (!token) return;
    localStorage.setItem("twiggy_token", token);
    fetchProfileAndData(token);

    const es = new EventSource(
      `/api/orders/stream?token=${encodeURIComponent(token)}`,
    );
    es.onmessage = (ev) => {
      const updated = JSON.parse(ev.data);
      setOrders((prev) => {
        const id = updated.order_id || updated.id;
        const exists = prev.some((o) => (o.id || o.order_id) === id);
        if (!exists) return [updated, ...prev];
        return prev.map((o) =>
          (o.id || o.order_id) === id ? { ...o, ...updated } : o,
        );
      });
    };
    return () => es.close();
  }, [token]);

  async function fetchProfileAndData(tok: string) {
    const headers = { Authorization: `Bearer ${tok}` };
    const [pRes, cRes, oRes] = await Promise.all([
      fetch("/api/profile", { headers }),
      fetch("/api/cart", { headers }),
      fetch("/api/orders", { headers }),
    ]);
    if (pRes.status === 401) {
      logout();
      return;
    }
    const pData = await pRes.json();
    setUser(pData.user);
    setDiet(pData.user.diet);
    setAllergens(pData.user.allergens || []);
    setCity(pData.user.city);
    setAddress(pData.user.address);
    setBudget(pData.user.default_budget);
    setCart(await cRes.json());
    setOrders((await oRes.json()).orders || []);
  }

  function logout() {
    localStorage.removeItem("twiggy_token");
    setToken("");
    setUser(null);
    setMessages([]);
    setPending(null);
    setOrders([]);
    setCart({ items: [] });
  }

  async function handleAuth(e: React.FormEvent) {
    e.preventDefault();
    setAuthError("");
    const endpoint =
      authMode === "signup" ? "/api/auth/signup" : "/api/auth/login";
    const body =
      authMode === "signup"
        ? {
            email,
            password,
            name,
            diet,
            allergens,
            city,
            address,
            default_budget: budget,
          }
        : { email, password };

    const res = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = await res.json();
    if (!res.ok) {
      setAuthError(data.error || "Authentication failed");
      return;
    }
    setToken(data.token);
  }

  async function handleQuickEvalLogin() {
    const res = await fetch("/api/eval/token", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ diet, allergens, city, budget, address }),
    });
    const data = await res.json();
    setToken(data.token);
  }

  async function saveProfile() {
    const res = await fetch("/api/profile", {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        diet,
        allergens,
        city,
        address,
        default_budget: budget,
      }),
    });
    const data = await res.json();
    if (res.ok) {
      setUser(data.user);
      setPending(null);
    }
  }

  async function changeQty(dish_id: string, quantity: number) {
    if (busy.current) return;
    busy.current = true;
    setPending(null);
    setLoading(true);
    try {
      const response = await fetch("/api/cart", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer " + token,
        },
        body: JSON.stringify({ dish_id, quantity, action: "set" }),
      });
      const result = await response.json();
      if (!response.ok) throw Error(result.error);
      setCart(result);
    } catch (e: any) {
      window.alert(e.message);
    } finally {
      busy.current = false;
      setLoading(false);
    }
  }

  async function sendMessage(textOverride?: string) {
    const text = (textOverride ?? input).trim();
    if (!text || loading || busy.current) return;
    busy.current = true;
    setPending(null);

    const nextMessages: ChatMsg[] = [
      ...messages,
      { role: "user", content: text },
    ];
    setMessages([
      ...nextMessages,
      { role: "assistant", content: "", traces: [] },
    ]);
    setInput("");
    setLoading(true);

    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          previewId: pending?.id,
          messages: nextMessages.map((m) => ({
            role: m.role,
            content: m.content,
          })),
        }),
      });

      if (!res.ok) throw Error("Check your login and try again.");
      const reader = res.body!.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n\n");
        buffer = lines.pop() || "";

        for (const chunk of lines) {
          if (!chunk.startsWith("data: ")) continue;
          const ev = JSON.parse(chunk.slice(6));

          if (ev.type === "done") {
            if (ev.data.previewId)
              setPending({
                id: ev.data.previewId,
                high: !!ev.data.highValueStep,
              });
            if (voiceEnabled && "speechSynthesis" in window) {
              window.speechSynthesis.cancel();
              const utterance = new SpeechSynthesisUtterance(ev.data.reply);
              utterance.lang = "en-IN";
              window.speechSynthesis.speak(utterance);
            }
          }
          setMessages((prev) => {
            const copy = [...prev];
            const last = { ...copy[copy.length - 1] };
            const traces = [...(last.traces || [])];

            if (ev.type === "tool_start") {
              traces.push({
                tool: ev.data.tool,
                args: ev.data.args,
                status: "running",
              });
              last.traces = traces;
            } else if (ev.type === "tool_end") {
              const idx = traces.findIndex(
                (t) => t.tool === ev.data.tool && t.status === "running",
              );
              if (idx >= 0) {
                traces[idx] = {
                  ...traces[idx],
                  result: ev.data.result,
                  duration_ms: ev.data.duration_ms,
                  status: "done",
                };
              }
              last.traces = traces;
            } else if (ev.type === "token") {
              last.content = ev.data;
            } else if (ev.type === "done") {
              last.content = ev.data.reply;
            } else if (ev.type === "error") {
              last.content = `Error: ${ev.data.error}`;
            }

            copy[copy.length - 1] = last;
            return copy;
          });
        }
      }

      const headers = { Authorization: `Bearer ${token}` };
      const [cRes, oRes] = await Promise.all([
        fetch("/api/cart", { headers }),
        fetch("/api/orders", { headers }),
      ]);
      setCart(await cRes.json());
      setOrders((await oRes.json()).orders || []);
    } catch {
      setPending(null);
      setMessages((prev) => [
        ...prev,
        {
          role: "assistant",
          content:
            "Connection interrupted. Refresh and check your orders before retrying.",
        },
      ]);
    } finally {
      busy.current = false;
      setLoading(false);
    }
  }

  function startVoiceInput() {
    const SpeechRec =
      (window as any).SpeechRecognition ||
      (window as any).webkitSpeechRecognition;
    if (!SpeechRec)
      return alert(
        "Web Speech API not supported in this browser (use Chrome/Edge).",
      );
    const rec = new SpeechRec();
    rec.lang = "en-IN";
    rec.interimResults = false;
    setListening(true);
    rec.onresult = (e: any) => {
      const transcript = e.results[0][0].transcript;
      setListening(false);
      sendMessage(transcript);
    };
    rec.onerror = () => setListening(false);
    rec.onend = () => setListening(false);
    rec.start();
  }

  if (!token || !user) {
    return (
      <div className="min-h-screen flex items-center justify-center p-4 bg-slate-950">
        <div className="w-full max-w-md bg-slate-900 border border-slate-800 rounded-2xl p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h1 className="text-2xl font-bold text-orange-400">Twiggy Genie</h1>
            <span className="text-xs px-2 py-1 rounded bg-slate-800 text-slate-300">
              MCP Powered
            </span>
          </div>

          <div className="flex gap-2">
            <button
              onClick={() => setAuthMode("signup")}
              className={`flex-1 py-2 rounded-lg text-sm font-medium ${authMode === "signup" ? "bg-orange-500 text-white" : "bg-slate-800 text-slate-300"}`}
            >
              Sign Up
            </button>
            <button
              onClick={() => setAuthMode("login")}
              className={`flex-1 py-2 rounded-lg text-sm font-medium ${authMode === "login" ? "bg-orange-500 text-white" : "bg-slate-800 text-slate-300"}`}
            >
              Log In
            </button>
          </div>

          <form onSubmit={handleAuth} className="space-y-3">
            {authMode === "signup" && (
              <input
                className="w-full px-3 py-2 rounded bg-slate-800 text-sm"
                placeholder="Name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
              />
            )}
            <input
              className="w-full px-3 py-2 rounded bg-slate-800 text-sm"
              type="email"
              placeholder="Email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
            <input
              className="w-full px-3 py-2 rounded bg-slate-800 text-sm"
              type="password"
              placeholder="Password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />

            {authMode === "signup" && (
              <>
                <div className="grid grid-cols-2 gap-2">
                  <select
                    className="px-3 py-2 rounded bg-slate-800 text-sm"
                    value={diet}
                    onChange={(e) => setDiet(e.target.value as Diet)}
                  >
                    <option value="veg">Veg</option>
                    <option value="jain">Jain</option>
                    <option value="eggetarian">Eggetarian</option>
                    <option value="nonveg">Non-Veg</option>
                  </select>
                  <select
                    className="px-3 py-2 rounded bg-slate-800 text-sm"
                    value={city}
                    onChange={(e) => setCity(e.target.value)}
                  >
                    {CITIES.map((c) => (
                      <option key={c}>{c}</option>
                    ))}
                  </select>
                </div>
                <input
                  className="w-full px-3 py-2 rounded bg-slate-800 text-sm"
                  placeholder="Delivery Address"
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                />
                <div className="flex flex-wrap gap-1.5">
                  {ALLERGEN_OPTIONS.map((a) => (
                    <button
                      type="button"
                      key={a}
                      onClick={() =>
                        setAllergens((prev) =>
                          prev.includes(a)
                            ? prev.filter((x) => x !== a)
                            : [...prev, a],
                        )
                      }
                      className={`text-xs px-2 py-1 rounded-full border ${allergens.includes(a) ? "bg-red-500/20 border-red-400 text-red-200" : "border-slate-700 text-slate-400"}`}
                    >
                      no {a}
                    </button>
                  ))}
                </div>
              </>
            )}

            {authError && <p className="text-xs text-red-400">{authError}</p>}
            <button
              type="submit"
              className="w-full py-2.5 rounded-lg bg-orange-500 hover:bg-orange-600 font-semibold text-sm"
            >
              {authMode === "signup" ? "Create Account" : "Log In"}
            </button>
          </form>

          <button
            onClick={handleQuickEvalLogin}
            className="w-full py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-slate-300"
          >
            Instant Guest Session (/api/eval/token)
          </button>
        </div>
      </div>
    );
  }

  const showConfirmBtn = pending && !loading && cart.items?.length > 0;

  return (
    <div className="h-screen flex flex-col bg-slate-950 text-slate-100">
      <header className="border-b border-slate-800 px-4 py-3 flex flex-wrap items-center justify-between gap-3 bg-slate-900/70">
        <div className="flex items-center gap-3">
          <span className="text-xl font-bold text-orange-400">
            Twiggy Genie
          </span>
          <span className="text-xs px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
            MCP Connected (/mcp)
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <select
            className="bg-slate-800 px-2 py-1 rounded"
            value={diet}
            onChange={(e) => setDiet(e.target.value as Diet)}
          >
            <option value="veg">Diet: Veg</option>
            <option value="jain">Diet: Jain</option>
            <option value="eggetarian">Diet: Eggetarian</option>
            <option value="nonveg">Diet: Non-Veg</option>
          </select>
          <select
            className="bg-slate-800 px-2 py-1 rounded"
            value={city}
            onChange={(e) => setCity(e.target.value)}
          >
            {CITIES.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
          <input
            className="bg-slate-800 px-2 py-1 rounded w-20"
            type="number"
            value={budget}
            onChange={(e) => setBudget(Number(e.target.value))}
            title="Default Budget ₹"
          />
          <button
            onClick={saveProfile}
            className="bg-slate-700 hover:bg-slate-600 px-2.5 py-1 rounded"
          >
            Save Profile
          </button>
          <button
            onClick={() => setVoiceEnabled((v) => !v)}
            className={`px-2.5 py-1 rounded ${voiceEnabled ? "bg-indigo-600" : "bg-slate-800 text-slate-400"}`}
          >
            {voiceEnabled ? "TTS On" : "TTS Off"}
          </button>
          <button
            onClick={logout}
            className="text-slate-400 hover:text-white px-2"
          >
            Logout
          </button>
        </div>
      </header>

      <div className="flex-1 grid grid-cols-1 lg:grid-cols-3 overflow-hidden">
        <div className="lg:col-span-2 flex flex-col border-r border-slate-800 overflow-hidden">
          <div className="flex-1 overflow-y-auto p-4 space-y-4">
            {messages.length === 0 && (
              <div className="bg-slate-900/60 border border-slate-800 rounded-xl p-4 text-sm text-slate-300 space-y-2">
                <p className="font-semibold text-white">
                  Try asking Genie
                </p>
                <div className="flex flex-wrap gap-2">
                  {[
                    "Order something spicy under 300 arriving in 30 mins",
                    "Suggest a light and healthy dinner",
                    "Get me a dessert under 150",
                  ].map((prompt) => (
                    <button
                      key={prompt}
                      onClick={() => sendMessage(prompt)}
                      className="text-xs px-3 py-1.5 rounded-full bg-slate-800 hover:bg-slate-700 text-orange-300"
                    >
                      "{prompt}"
                    </button>
                  ))}
                </div>
              </div>
            )}

            {messages.map((m, i) => (
              <div
                key={i}
                className={`flex flex-col ${m.role === "user" ? "items-end" : "items-start"}`}
              >
                {m.traces && m.traces.length > 0 && (
                  <div className="mb-1.5 w-full max-w-xl space-y-1">
                    {m.traces.map((t, idx) => (
                      <details
                        key={idx}
                        className="bg-slate-900 border border-slate-800 rounded-lg px-3 py-1.5 text-xs"
                      >
                        <summary className="cursor-pointer flex items-center justify-between text-slate-300">
                          <span>
                            {t.status === "running"
                              ? "⏳"
                              : t.result?.error
                                ? "⚠️"
                                : "✅"}{" "}
                            MCP Tool:{" "}
                            <strong className="text-orange-300">
                              {t.tool}
                            </strong>
                          </span>
                          {t.duration_ms !== undefined && (
                            <span className="text-slate-500">
                              {t.duration_ms}ms
                            </span>
                          )}
                        </summary>
                        <pre className="mt-2 text-[11px] text-slate-400 overflow-x-auto">
                          Args: {JSON.stringify(t.args)}
                          {"\n"}Result: {JSON.stringify(t.result, null, 2)}
                        </pre>
                      </details>
                    ))}
                  </div>
                )}

                <div
                  className={`max-w-xl rounded-2xl px-4 py-2.5 text-sm whitespace-pre-wrap ${
                    m.role === "user"
                      ? "bg-orange-500 text-white"
                      : "bg-slate-800 text-slate-100"
                  }`}
                >
                  {(m.role === "assistant"
                    ? m.content.replace(/\\?\*/g, "")
                    : m.content) ||
                    (loading && i === messages.length - 1
                      ? "Genie is thinking..."
                      : "")}
                </div>
              </div>
            ))}
            <div ref={chatEndRef} />
          </div>

          {showConfirmBtn && (
            <div className="px-4 py-2 bg-slate-900 border-t border-slate-800 flex items-center justify-between">
              <span className="text-xs text-slate-300">
                Cart preview ready (₹{cart.total}). Confirm to place order?
              </span>
              <button
                onClick={() =>
                  sendMessage(
                    pending?.high
                      ? "confirm high value"
                      : "yes, place the order",
                  )
                }
                className="px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold"
              >
                {pending?.high
                  ? "Confirm high value"
                  : cart.total > 2000
                    ? "Continue"
                    : "Yes, Place Order"}
              </button>
            </div>
          )}

          <form
            onSubmit={(e) => {
              e.preventDefault();
              sendMessage();
            }}
            className="p-3 border-t border-slate-800 flex gap-2 bg-slate-900/50"
          >
            <button
              type="button"
              onClick={startVoiceInput}
              className={`px-3 py-2 rounded-xl text-sm ${listening ? "bg-red-600 animate-pulse" : "bg-slate-800 hover:bg-slate-700"}`}
              title="Voice ordering in English"
            >
              🎤
            </button>
            <input
              className="flex-1 bg-slate-800 rounded-xl px-4 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-orange-500"
              placeholder="Ask Genie what you'd like to eat..."
              value={input}
              onChange={(e) => setInput(e.target.value)}
            />
            <button
              disabled={loading}
              className="px-5 py-2 rounded-xl bg-orange-500 hover:bg-orange-600 disabled:opacity-50 text-sm font-semibold"
            >
              Send
            </button>
          </form>
        </div>

        <aside className="p-4 space-y-5 overflow-y-auto bg-slate-900/30">
          <div className="bg-slate-900 border border-slate-800 rounded-xl p-3 space-y-2">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              Active Safety Guardrails
            </h2>
            <p className="text-xs text-slate-300">
              Diet: <strong className="text-emerald-400">{user.diet}</strong>
            </p>
            <input
              className="w-full bg-slate-800 px-2 py-1 rounded text-xs text-slate-200"
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              placeholder="Delivery Address"
            />
            <div className="flex flex-wrap gap-1">
              {ALLERGEN_OPTIONS.map((a) => (
                <button
                  key={a}
                  onClick={() => {
                    const next = allergens.includes(a)
                      ? allergens.filter((x) => x !== a)
                      : [...allergens, a];
                    setAllergens(next);
                  }}
                  className={`text-[11px] px-2 py-0.5 rounded-full border ${
                    allergens.includes(a)
                      ? "bg-red-500/20 border-red-400 text-red-200"
                      : "border-slate-700 text-slate-500"
                  }`}
                >
                  {a}
                </button>
              ))}
            </div>
            <p className="text-[10px] text-slate-500">
              Click "Save Profile" in the top bar after editing.
            </p>
          </div>

          <div className="bg-slate-900 border border-slate-800 rounded-xl p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="font-semibold text-sm">Live Cart</h2>
              {cart.restaurant && (
                <span className="text-xs text-orange-300">
                  {cart.restaurant.name}
                </span>
              )}
            </div>
            {!cart.items?.length ? (
              <p className="text-xs text-slate-500">Your cart is empty.</p>
            ) : (
              <>
                <ul className="space-y-2 text-xs">
                  {cart.items.map((item: any) => (
                    <li key={item.dish_id} className="flex justify-between">
                      <div className="flex items-center gap-2">
                        <button
                          disabled={loading}
                          className="px-2 rounded bg-slate-700"
                          aria-label={"Decrease " + item.name}
                          onClick={() =>
                            changeQty(item.dish_id, item.quantity - 1)
                          }
                        >
                          −
                        </button>
                        <span>
                          {item.quantity}× {item.name}
                        </span>
                        <button
                          disabled={loading}
                          className="px-2 rounded bg-slate-700"
                          aria-label={"Increase " + item.name}
                          onClick={() =>
                            changeQty(item.dish_id, item.quantity + 1)
                          }
                        >
                          +
                        </button>
                      </div>
                      <span className="font-medium">₹{item.line_total}</span>
                    </li>
                  ))}
                </ul>
                {!pending && (
                  <button
                    disabled={loading}
                    className="w-full py-2 rounded-lg bg-orange-500 text-sm font-semibold disabled:opacity-50"
                    onClick={() => sendMessage("Review cart")}
                  >
                    Review cart
                  </button>
                )}
                <div className="border-t border-slate-800 pt-2 flex justify-between text-sm font-semibold">
                  <span>Total (ETA {cart.eta_minutes}m)</span>
                  <span className="text-orange-400">₹{cart.total}</span>
                </div>
              </>
            )}
          </div>

          <div className="bg-slate-900 border border-slate-800 rounded-xl p-4 space-y-3">
            <h2 className="font-semibold text-sm">Live Order Tracking (SSE)</h2>
            {!orders.length ? (
              <p className="text-xs text-slate-500">No orders placed yet.</p>
            ) : (
              <div className="space-y-3">
                {orders.map((o) => {
                  const stepIdx = ORDER_STEPS.indexOf(o.status);
                  return (
                    <div
                      key={o.id || o.order_id}
                      className="p-3 rounded-lg bg-slate-950 border border-slate-800 space-y-2 text-xs"
                    >
                      <div className="flex justify-between font-semibold">
                        <span>{o.id || o.order_id}</span>
                        <span className="text-emerald-400">{o.status}</span>
                      </div>
                      <p className="text-slate-400">
                        {o.restaurant_name || o.restaurant?.name} • ₹
                        {o.total_amount}
                      </p>
                      {o.status !== "CANCELLED" && (
                        <div className="grid grid-cols-5 gap-1 pt-1">
                          {ORDER_STEPS.map((s, idx) => (
                            <div
                              key={s}
                              title={s}
                              className={`h-1.5 rounded-full ${idx <= stepIdx ? "bg-emerald-500" : "bg-slate-800"}`}
                            />
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}
