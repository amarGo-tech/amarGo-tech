import { useState, type ChangeEvent, type FormEvent } from "react";
import { isMarketCategory, marketCategoryLabels, subcategoriesOf } from "../../shared/marketCategories";

export type ProductItem = {
  id: string;
  name: string;
  sku: string;
  category: string;
  price: string;
  stockCount: number;
  description: string;
  imageUrl: string;
};

export type StoreProfile = {
  name: string;
  logoUrl: string;
  phone: string;
  email: string;
  address: string;
  description: string;
  categories: string[];
};

export const emptyProfile: StoreProfile = { name: "", logoUrl: "", phone: "", email: "", address: "", description: "", categories: [] };

export function readStored<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

export function writeStored(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false; // Browser storage is full or blocked.
  }
}

// Uploaded pictures are scaled down so that they fit in browser storage.
async function scaledImage(file: File, maxSize: number, type: "image/png" | "image/jpeg") {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, maxSize / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const context = canvas.getContext("2d")!;
  if (type === "image/jpeg") {
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, canvas.width, canvas.height);
  }
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return canvas.toDataURL(type, 0.82);
}

function ImageField({ label, value, maxSize, type, onChange }: {
  label: string;
  value: string;
  maxSize: number;
  type: "image/png" | "image/jpeg";
  onChange: (value: string) => void;
}) {
  const [error, setError] = useState("");

  async function pick(event: ChangeEvent<HTMLInputElement>) {
    const input = event.target;
    const file = input.files?.[0];
    if (!file) return;
    setError("");
    try {
      onChange(await scaledImage(file, maxSize, type));
    } catch {
      setError("Зургийг уншиж чадсангүй. Өөр зураг сонгоно уу.");
    }
    input.value = "";
  }

  return (
    <div className="store-image-field">
      <span>{label}</span>
      <div>
        {value ? <img alt="" src={value} /> : <i aria-hidden="true">+</i>}
        <input accept="image/*" aria-label={label} onChange={pick} type="file" />
        {value ? <button onClick={() => onChange("")} type="button">Зураг арилгах</button> : null}
      </div>
      {error ? <p role="alert">{error}</p> : null}
    </div>
  );
}

export function ProductFormModal({ product, categories, onClose, onSave }: {
  product: ProductItem | null;
  categories: string[];
  onClose: () => void;
  onSave: (product: ProductItem) => void;
}) {
  const [name, setName] = useState(product?.name ?? "");
  const options = categories.length ? categories : marketCategoryLabels;
  const [category, setCategory] = useState(product && isMarketCategory(product.category) ? product.category : subcategoriesOf(options[0])[0] ?? options[0]);
  const [price, setPrice] = useState(product?.price.replace(/\D/g, "") ?? "");
  const [stock, setStock] = useState(product ? String(product.stockCount) : "");
  const [description, setDescription] = useState(product?.description ?? "");
  const [imageUrl, setImageUrl] = useState(product?.imageUrl ?? "");
  const [error, setError] = useState("");

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!name.trim() || !(Number(price) > 0)) {
      setError("Нэр, үнээ зөв оруулна уу.");
      return;
    }
    onSave({
      id: product?.id ?? "",
      sku: product?.sku ?? `SKU-${Date.now().toString(36).toUpperCase()}`,
      name: name.trim(),
      category,
      price: `₮${Number(price).toLocaleString("mn-MN")}`,
      stockCount: Number(stock || 0),
      description: description.trim(),
      imageUrl,
    });
  }

  const title = product ? "Бараа засах" : "Бараа нэмэх";

  return (
    <section className="store-stock-modal" aria-label={title} role="dialog">
      <div>
        <header>
          <span>{title}</span>
          <button onClick={onClose} type="button" aria-label="Хаах">×</button>
        </header>
        <form className="store-edit-form" onSubmit={submit}>
          <label>Барааны нэр<input onChange={(event) => setName(event.target.value)} required value={name} /></label>
          <label>Ангилал
            <select onChange={(event) => setCategory(event.target.value)} value={category}>
              {(product && isMarketCategory(product.category) ? [...new Set([...options, ...marketCategoryLabels.filter((main) => main === product.category || subcategoriesOf(main).includes(product.category))])] : options).map((main) => (
                <optgroup key={main} label={main}>
                  {subcategoriesOf(main).map((sub) => <option key={sub} value={sub}>{sub}</option>)}
                  <option value={main}>{main} (бусад)</option>
                </optgroup>
              ))}
            </select>
          </label>
          <label>Үнэ (₮)<input inputMode="numeric" onChange={(event) => setPrice(event.target.value.replace(/\D/g, ""))} required value={price} /></label>
          <label>Үлдэгдэл (ш)<input inputMode="numeric" onChange={(event) => setStock(event.target.value.replace(/\D/g, ""))} placeholder="0" value={stock} /></label>
          <label>Тайлбар<textarea onChange={(event) => setDescription(event.target.value)} rows={2} value={description} /></label>
          <ImageField label="Барааны зураг" maxSize={480} onChange={setImageUrl} type="image/jpeg" value={imageUrl} />
          {error ? <p role="alert">{error}</p> : null}
          <footer>
            <button onClick={onClose} type="button">Болих</button>
            <button type="submit">Хадгалах</button>
          </footer>
        </form>
      </div>
    </section>
  );
}

export function ConfirmDeleteModal({ name, onCancel, onConfirm }: {
  name: string;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <section className="store-stock-modal" aria-label="Бараа устгах" role="alertdialog">
      <div>
        <header>
          <span>Бараа устгах уу?</span>
          <button onClick={onCancel} type="button" aria-label="Хаах">×</button>
        </header>
        <p className="store-confirm-text">«{name}» барааг устгах гэж байна. Устгасны дараа сэргээх боломжгүй.</p>
        <footer>
          <button autoFocus onClick={onCancel} type="button">Болих</button>
          <button onClick={onConfirm} type="button">Тийм, устгах</button>
        </footer>
      </div>
    </section>
  );
}

export function StoreSettingsPanel({ title, profile, onSave }: {
  title: string;
  profile: StoreProfile;
  onSave: (profile: StoreProfile) => Promise<string | null>;
}) {
  const [draft, setDraft] = useState(profile);
  const [message, setMessage] = useState("");

  function update(patch: Partial<StoreProfile>) {
    setDraft((current) => ({ ...current, ...patch }));
    setMessage("");
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft.name.trim()) {
      setMessage("Дэлгүүрийн нэрээ оруулна уу.");
      return;
    }
    setMessage("Хадгалж байна...");
    const error = await onSave({
      ...draft,
      name: draft.name.trim(),
      phone: draft.phone.trim(),
      email: draft.email.trim(),
      address: draft.address.trim(),
      description: draft.description.trim(),
    });
    setMessage(error ?? "Тохиргоо хадгалагдлаа.");
  }

  return (
    <article className="store-dash-card store-dash-wide store-settings-panel">
      <h2>{title}</h2>
      <form className="store-edit-form" onSubmit={submit}>
        <ImageField label="Дэлгүүрийн лого" maxSize={256} onChange={(logoUrl) => update({ logoUrl })} type="image/png" value={draft.logoUrl} />
        <label>Дэлгүүрийн нэр<input onChange={(event) => update({ name: event.target.value })} required value={draft.name} /></label>
        <label>Утас<input inputMode="tel" onChange={(event) => update({ phone: event.target.value })} value={draft.phone} /></label>
        <label>
          Бараа олгох код авах Gmail
          <input onChange={(event) => update({ email: event.target.value })} placeholder="name@gmail.com" type="email" value={draft.email} />
          <small>Хүргэлтийн ажилтан ирэхэд 6 оронтой код энэ хаяг руу очно.</small>
        </label>
        <label>
          Хаяг
          <input onChange={(event) => update({ address: event.target.value })} placeholder="Дүүрэг, хороо, гудамж, байр, давхар" value={draft.address} />
          <small>Хэрэглэгч таны дэлгүүрийг сонгоход энэ хаяг харагдана.</small>
        </label>
        <label>Танилцуулга<textarea onChange={(event) => update({ description: event.target.value })} rows={3} value={draft.description} /></label>
        <fieldset className="store-category-picker">
          <legend>Дэлгүүрийн ангилал (маркет дээр энэ шүүлтүүрт гарна)</legend>
          {marketCategoryLabels.map((category) => {
            const selected = draft.categories.includes(category);
            return (
              <button
                aria-pressed={selected}
                className={selected ? "active" : ""}
                key={category}
                onClick={() => update({ categories: selected ? draft.categories.filter((item) => item !== category) : [...draft.categories, category] })}
                type="button"
              >
                {category}
              </button>
            );
          })}
        </fieldset>
        {message ? <p role="status">{message}</p> : null}
        <footer>
          <button type="submit">Хадгалах</button>
        </footer>
      </form>
    </article>
  );
}
