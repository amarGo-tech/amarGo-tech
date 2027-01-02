import { useState, type FormEvent } from "react";

export type DeliveryRating = { score: number; comment: string };

type OrderRatingProps = {
  rating: DeliveryRating | null;
  onSave: (rating: DeliveryRating) => Promise<void>;
};

// Stars under a delivered order. A tapped star is saved at once; the comment is optional.
export function OrderRating({ rating, onSave }: OrderRatingProps) {
  const [comment, setComment] = useState(rating?.comment ?? "");
  const [savingScore, setSavingScore] = useState(0);
  const [error, setError] = useState("");
  const score = savingScore || rating?.score || 0;
  const commentSaved = comment.trim() === (rating?.comment ?? "");

  async function save(nextScore: number) {
    setSavingScore(nextScore);
    setError("");
    try {
      await onSave({ score: nextScore, comment: comment.trim() });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Үнэлгээ хадгалагдсангүй. Дахин оролдоно уу.");
    } finally {
      setSavingScore(0);
    }
  }

  function saveComment(event: FormEvent) {
    event.preventDefault();
    void save(score);
  }

  return (
    <div className="landing-order-rating">
      <strong>{rating ? "Таны үнэлгээ" : "Хүргэлтээ үнэлнэ үү"}</strong>
      <div aria-label="Хүргэлтийн үнэлгээ" className="landing-order-stars" role="group">
        {[1, 2, 3, 4, 5].map((star) => (
          <button
            aria-label={`${star} од`}
            aria-pressed={star === score}
            className={star <= score ? "filled" : ""}
            disabled={savingScore > 0}
            key={star}
            onClick={() => void save(star)}
            type="button"
          >
            ★
          </button>
        ))}
      </div>
      {rating ? (
        <form onSubmit={saveComment}>
          <input
            aria-label="Сэтгэгдэл"
            maxLength={200}
            onChange={(event) => setComment(event.target.value)}
            placeholder="Сэтгэгдэл (заавал биш)"
            value={comment}
          />
          {commentSaved ? null : <button disabled={savingScore > 0} type="submit">Илгээх</button>}
        </form>
      ) : null}
      {error ? <p role="alert">{error}</p> : null}
    </div>
  );
}
