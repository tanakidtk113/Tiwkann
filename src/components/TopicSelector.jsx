import React, { useId } from "react";

export default function TopicSelector({
  categoryId = "",
  subjectId = "",
  value = "",
  onChange,
}) {
  const isSubjectSelected = Boolean(categoryId && subjectId);
  const inputId = useId();

  return (
    <div className="topic-selector">
      <div className="form-group">
        <label htmlFor={inputId}>
          หัวข้อการติว *
        </label>

        <input
          id={inputId}
          name="topic"
          type="text"
          value={value}
          onChange={(event) => onChange?.(event.target.value)}
          placeholder={
            isSubjectSelected
              ? "พิมพ์หัวข้อการติวที่ต้องการ"
              : "กรุณาเลือกรายวิชาก่อน"
          }
          disabled={!isSubjectSelected}
          maxLength={150}
          required
        />

        {isSubjectSelected && (
          <p className="form-hint">
            พิมพ์หัวข้อที่ต้องการได้เลย เช่น ติวข้อสอบกลางภาค
          </p>
        )}
      </div>
    </div>
  );
}
