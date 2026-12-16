import React, { useState, useId } from "react";

import {
  getCategories,
  getSubjectsByCategory,
} from "../data/subjects";

// ==========================================
// TIWKANN - SUBJECT SELECTOR
// ==========================================

const OTHER = "__other__";

export default function SubjectSelector({
  categoryId = "",
  subjectId = "",
  customCategory = "",
  customSubject = "",
  onChange,
}) {
  const [search, setSearch] = useState("");
  const [isOpen, setIsOpen] = useState(false);

  const inputId = useId();
  const listId = useId();
  const categoryInputId = useId();
  const customCategoryInputId = useId();

  const categories = getCategories();

  const availableSubjects =
    categoryId && categoryId !== OTHER
      ? getSubjectsByCategory(categoryId)
      : [];

  const filteredSubjects = availableSubjects.filter(
    (subject) =>
      subject.name
        .toLocaleLowerCase()
        .includes(search.trim().toLocaleLowerCase())
  );

  const selectedSubject = availableSubjects.find(
    (subject) => subject.id === subjectId
  );

  // ==========================================
  // UPDATE SELECTION
  // ==========================================

  function updateSelection(changes) {
    onChange?.({
      categoryId,
      subjectId,
      customCategory,
      customSubject,
      ...changes,
    });
  }

  // ==========================================
  // CATEGORY CHANGE
  // ==========================================

  function handleCategoryChange(event) {
    const nextCategory = event.target.value;

    setSearch("");
    setIsOpen(false);

    updateSelection({
      categoryId: nextCategory,
      subjectId: "",
      customCategory: "",
      customSubject: "",
    });
  }

  // ==========================================
  // SUBJECT CHANGE
  // ==========================================

  function handleSubjectChange(nextSubject) {
    setSearch("");
    setIsOpen(false);

    updateSelection({
      subjectId: nextSubject,
      customSubject: "",
    });
  }

  // ==========================================
  // COMPONENT UI
  // ==========================================

  return (
    <div className="subject-selector">

      {/* CATEGORY */}

      <div className="form-group">
        <label htmlFor={categoryInputId}>
          หมวดหมู่วิชา *
        </label>

        <select
          id={categoryInputId}
          value={categoryId}
          onChange={handleCategoryChange}
          required
        >
          <option value="">
            เลือกหมวดหมู่วิชา
          </option>

          {categories.map((category) => (
            <option
              key={category.id}
              value={category.id}
            >
              {category.name}
            </option>
          ))}

          <option value={OTHER}>
            อื่น ๆ (ระบุเอง)
          </option>
        </select>
      </div>

      {/* CUSTOM CATEGORY */}

      {categoryId === OTHER && (
        <div className="form-group">
          <label htmlFor={customCategoryInputId}>
            ระบุหมวดหมู่วิชา *
          </label>

          <input
            id={customCategoryInputId}
            type="text"
            value={customCategory}
            onChange={(event) =>
              updateSelection({
                customCategory: event.target.value,
              })
            }
            placeholder="เช่น เกษตรศาสตร์"
            maxLength={100}
            required
          />
        </div>
      )}

      {/* SUBJECT */}

      <div className="form-group">
        <label htmlFor={inputId}>
          รายวิชา *
        </label>

        {categoryId === OTHER ? (

          <input
            id={inputId}
            type="text"
            value={customSubject}
            onChange={(event) =>
              updateSelection({
                subjectId: OTHER,
                customSubject: event.target.value,
              })
            }
            placeholder="ระบุชื่อรายวิชา..."
            maxLength={100}
            required
          />

        ) : subjectId === OTHER ? (

          <div className="form-group">
            <input
              id={inputId}
              type="text"
              value={customSubject}
              onChange={(event) =>
                updateSelection({
                  customSubject: event.target.value,
                })
              }
              placeholder="ระบุชื่อรายวิชา..."
              maxLength={100}
              required
            />

            <button
              type="button"
              className="secondary-btn"
              onClick={() => handleSubjectChange("")}
            >
              ← กลับไปเลือกรายวิชา
            </button>
          </div>

        ) : (

          <div className="subject-combobox">

            <input
              id={inputId}
              type="text"
              role="combobox"
              aria-expanded={isOpen}
              aria-controls={listId}
              aria-autocomplete="list"
              aria-haspopup="listbox"
              value={
                isOpen
                  ? search
                  : selectedSubject?.name || ""
              }
              onChange={(event) => {
                setSearch(event.target.value);
                setIsOpen(true);

                if (subjectId) {
                  updateSelection({
                    subjectId: "",
                    customSubject: "",
                  });
                }
              }}
              onFocus={() => {
                setSearch("");
                setIsOpen(true);
              }}
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  setIsOpen(false);
                }

                if (
                  event.key === "Enter" &&
                  isOpen &&
                  filteredSubjects.length === 1
                ) {
                  event.preventDefault();

                  handleSubjectChange(
                    filteredSubjects[0].id
                  );
                }
              }}
              onBlur={(event) => {
                if (
                  !event.currentTarget.parentElement.contains(
                    event.relatedTarget
                  )
                ) {
                  setIsOpen(false);
                }
              }}
              placeholder={
                categoryId
                  ? "ค้นหาหรือเลือกรายวิชา..."
                  : "กรุณาเลือกหมวดหมู่ก่อน"
              }
              disabled={!categoryId}
              autoComplete="off"
              required
            />

            {isOpen && categoryId && (
              <div
                id={listId}
                className="subject-options"
                role="listbox"
              >
                {filteredSubjects.map((subject) => (
                  <button
                    key={subject.id}
                    type="button"
                    role="option"
                    aria-selected={
                      subject.id === subjectId
                    }
                    onMouseDown={(event) =>
                      event.preventDefault()
                    }
                    onClick={() =>
                      handleSubjectChange(subject.id)
                    }
                  >
                    {subject.name}
                  </button>
                ))}

                <button
                  type="button"
                  role="option"
                  aria-selected={false}
                  onMouseDown={(event) =>
                    event.preventDefault()
                  }
                  onClick={() =>
                    handleSubjectChange(OTHER)
                  }
                >
                  + อื่น ๆ (ระบุเอง)
                </button>

              </div>
            )}

          </div>
        )}
      </div>

    </div>
  );
}