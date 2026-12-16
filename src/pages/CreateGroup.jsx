import React, { useState } from "react";
import { useNavigate } from "react-router-dom";

import SubjectSelector from "../components/SubjectSelector";
import TopicSelector from "../components/TopicSelector";
import { api } from "../lib/api";

// ==========================================
// TIWKANN - CREATE GROUP PAGE
// ==========================================

const initialForm = {
  title: "",
  categoryId: "",
  subjectId: "",
  customCategory: "",
  customSubject: "",
  topic: "",
  date: "",
  startTime: "",
  endTime: "",
  mode: "ออนไลน์",
  location: "",
  maxMembers: 5,
  description: "",
};

function getLocalDate(date) {
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("-");
}

function getLocalTime(date) {
  return [
    String(date.getHours()).padStart(2, "0"),
    String(date.getMinutes()).padStart(2, "0"),
  ].join(":");
}

const hourOptions = Array.from(
  { length: 24 },
  (_, hour) => String(hour).padStart(2, "0")
);
const minuteOptions = Array.from(
  { length: 60 },
  (_, minute) => String(minute).padStart(2, "0")
);

function TimeInput({
  id,
  label,
  value,
  minimum,
  hintId,
  hint,
  onChange,
}) {
  const [hour, minute] = value ? value.split(":") : ["", ""];
  const minimumParts = minimum ? minimum.split(":") : ["", ""];
  const minimumHour = minimumParts[0];
  const minimumMinute = minimumParts[1];

  function updateTime(part, nextValue) {
    const nextHour = part === "hour" ? nextValue : hour;
    let nextMinute = part === "minute" ? nextValue : minute;
    if (part === "hour" && nextHour) {
      if (!nextMinute) {
        nextMinute =
          minimumHour && nextHour === minimumHour
            ? minimumMinute
            : "00";
      } else if (
        minimumHour &&
        nextHour === minimumHour &&
        nextMinute < minimumMinute
      ) {
        nextMinute = minimumMinute;
      }
    }

    onChange(nextHour && nextMinute ? `${nextHour}:${nextMinute}` : "");
  }

  return (
    <div className="form-group">
      <span className="form-label">{label} *</span>

      <div className="time-picker">
        <label className="sr-only" htmlFor={`${id}-hour`}>
          {label}: ชั่วโมง
        </label>
        <select
          id={`${id}-hour`}
          value={hour}
          aria-describedby={hintId}
          onChange={(event) => updateTime("hour", event.target.value)}
          required
        >
          <option value="" disabled>
            ชม.
          </option>
          {hourOptions.map((option) => (
            <option
              key={option}
              value={option}
              disabled={Boolean(minimumHour && option < minimumHour)}
            >
              {option}
            </option>
          ))}
        </select>

        <span className="time-separator" aria-hidden="true">:</span>

        <label className="sr-only" htmlFor={`${id}-minute`}>
          {label}: นาที
        </label>
        <select
          id={`${id}-minute`}
          value={minute}
          aria-describedby={hintId}
          onChange={(event) => updateTime("minute", event.target.value)}
          disabled={!hour}
          required
        >
          <option value="" disabled>
            นาที
          </option>
          {minuteOptions.map((option) => (
            <option
              key={option}
              value={option}
              disabled={
                Boolean(minimumHour && hour < minimumHour) ||
                Boolean(
                  minimumHour &&
                  hour === minimumHour &&
                  option < minimumMinute
                )
              }
            >
              {option}
            </option>
          ))}
        </select>

        <span className="time-unit">น.</span>
      </div>

      {hint && (
        <p className="form-hint" id={hintId}>
          {hint}
        </p>
      )}
    </div>
  );
}

export default function CreateGroup() {
  const [form, setForm] = useState(initialForm);
  const [notice, setNotice] = useState("");
  const [saving, setSaving] = useState(false);
  const navigate = useNavigate();
  const now = new Date();
  const localToday = getLocalDate(now);
  const currentTime = getLocalTime(now);
  const isToday = form.date === localToday;
  const startTimeMinimum = isToday ? currentTime : undefined;
  const endTimeMinimum = isToday
    ? form.startTime > currentTime
      ? form.startTime
      : currentTime
    : form.startTime || undefined;

  // ==========================================
  // UPDATE FORM
  // ==========================================

  function updateForm(field, value) {
    setForm((previous) => ({
      ...previous,
      [field]: value,
    }));
  }

  // ==========================================
  // SUBJECT CHANGE
  // ==========================================

  function handleSubjectChange({
    categoryId,
    subjectId,
    customCategory = "",
    customSubject = "",
  }) {
    setForm((previous) => ({
      ...previous,
      categoryId,
      subjectId,
      customCategory,
      customSubject,
      topic: "",
    }));
  }

  // ==========================================
  // FORM SUBMIT
  // ==========================================

  async function handleSubmit(event) {
    event.preventDefault();
    setNotice("");

    const maxMembers = Number(form.maxMembers);

    if (
      !form.title.trim() ||
      !form.categoryId ||
      !form.subjectId ||
      (form.categoryId === "__other__" &&
        !form.customCategory.trim()) ||
      (form.subjectId === "__other__" &&
        !form.customSubject.trim()) ||
      !form.topic.trim() ||
      !form.date ||
      !form.startTime ||
      !form.endTime ||
      !form.location.trim()
    ) {
      setNotice("กรุณากรอกข้อมูลที่จำเป็นให้ครบถ้วน");
      return;
    }

    if (form.endTime <= form.startTime) {
      setNotice("เวลาสิ้นสุดต้องมากกว่าเวลาเริ่มต้น");
      return;
    }

    if (
      !Number.isInteger(maxMembers) ||
      maxMembers < 2 ||
      maxMembers > 100
    ) {
      setNotice("จำนวนสมาชิกต้องอยู่ระหว่าง 2-100 คน");
      return;
    }

    const submittedAt = new Date();
    const submittedToday = getLocalDate(submittedAt);
    const submittedTime = getLocalTime(submittedAt);

    if (form.date < submittedToday) {
      setNotice("ไม่สามารถเลือกวันที่ผ่านมาแล้วได้");
      return;
    }

    if (form.date === submittedToday && form.startTime < submittedTime) {
      setNotice("เวลาเริ่มต้นต้องไม่อยู่ในอดีต");
      return;
    }

    setSaving(true);
    try {
      const result = await api("/api/groups", {
        method: "POST",
        body: JSON.stringify({
          ...form,
          maxMembers,
        }),
      });
      navigate("/my-groups", {
        replace: true,
        state: { notice: result.message },
      });
    } catch (requestError) {
      setNotice(requestError.message);
    } finally {
      setSaving(false);
    }
  }

  // ==========================================
  // PAGE UI
  // ==========================================

  return (
    <main className="create-group-page">
      <div className="container">

        {/* PAGE HEADER */}

        <div className="section-heading">
          <div>
            <span className="section-kicker">
              CREATE STUDY GROUP
            </span>

            <h2>สร้างกลุ่มติวใหม่ ✨</h2>

            <p>
              กำหนดวิชา หัวข้อ วันเวลา และสถานที่
              เพื่อหาเพื่อนติวที่สนใจเหมือนกัน
            </p>
          </div>
        </div>

        {/* CREATE GROUP FORM */}

        <form
          className="create-group-form"
          onSubmit={handleSubmit}
        >

          {/* GROUP TITLE */}

          <div className="form-group">
            <label htmlFor="group-title">
              ชื่อกลุ่มติว *
            </label>

            <input
              id="group-title"
              type="text"
              value={form.title}
              onChange={(event) =>
                updateForm("title", event.target.value)
              }
              placeholder="เช่น ติวแคลคูลัสก่อนสอบกลางภาค"
              maxLength={100}
              required
            />
          </div>

          {/* SUBJECT SELECTOR */}

          <SubjectSelector
            categoryId={form.categoryId}
            subjectId={form.subjectId}
            customCategory={form.customCategory}
            customSubject={form.customSubject}
            onChange={handleSubjectChange}
          />

          {/* TOPIC SELECTOR */}

          <TopicSelector
            key={`${form.categoryId}-${form.subjectId}`}
            categoryId={form.categoryId}
            subjectId={form.subjectId}
            value={form.topic}
            onChange={(value) =>
              updateForm("topic", value)
            }
          />

          {/* DATE */}

          <div className="form-group">
            <label htmlFor="group-date">
              วันที่ติว *
            </label>

            <input
              id="group-date"
              type="date"
              value={form.date}
              min={localToday}
              onChange={(event) => {
                const nextDate = event.target.value;
                setForm((previous) => ({
                  ...previous,
                  date: nextDate,
                  startTime:
                    nextDate === localToday &&
                    previous.startTime &&
                    previous.startTime < currentTime
                      ? ""
                      : previous.startTime,
                  endTime:
                    nextDate === localToday &&
                    previous.endTime &&
                    previous.endTime < currentTime
                      ? ""
                      : previous.endTime,
                }));
              }}
              required
            />
          </div>

          {/* START TIME */}

          <TimeInput
            id="group-start-time"
            label="เวลาเริ่มต้น"
            value={form.startTime}
            minimum={startTimeMinimum}
            hintId="time-format-hint"
            hint="เลือกระบบ 24 ชั่วโมง เช่น 14:30 น. (บ่ายสองครึ่ง)"
            onChange={(nextStartTime) => {
              setForm((previous) => ({
                ...previous,
                startTime: nextStartTime,
                endTime:
                  previous.endTime &&
                  previous.endTime <= nextStartTime
                    ? ""
                    : previous.endTime,
              }));
            }}
          />

          {/* END TIME */}

          <TimeInput
            id="group-end-time"
            label="เวลาสิ้นสุด"
            value={form.endTime}
            minimum={endTimeMinimum}
            hintId="time-format-hint"
            onChange={(value) => updateForm("endTime", value)}
          />

          {/* STUDY MODE */}

          <div className="form-group">
            <label htmlFor="group-mode">
              รูปแบบการติว *
            </label>

            <select
              id="group-mode"
              value={form.mode}
              onChange={(event) => {
                setForm((previous) => ({
                  ...previous,
                  mode: event.target.value,
                  location: "",
                }));
              }}
              required
            >
              <option value="ออนไลน์">
                ออนไลน์
              </option>

              <option value="ออนไซต์">
                ออนไซต์
              </option>
            </select>
          </div>

          {/* LOCATION */}

          <div className="form-group">
            <label htmlFor="group-location">
              {form.mode === "ออนไลน์"
                ? "แพลตฟอร์ม / ลิงก์ห้องติว *"
                : "สถานที่ติว *"}
            </label>

            <input
              id="group-location"
              type="text"
              value={form.location}
              onChange={(event) =>
                updateForm("location", event.target.value)
              }
              placeholder={
                form.mode === "ออนไลน์"
                  ? "เช่น Discord, Google Meet"
                  : "เช่น ห้องสมุดมหาวิทยาลัย"
              }
              maxLength={200}
              required
            />
          </div>

          {/* MAX MEMBERS */}

          <div className="form-group">
            <label htmlFor="group-max-members">
              จำนวนสมาชิกสูงสุด *
            </label>

            <input
              id="group-max-members"
              type="number"
              min="2"
              max="100"
              step="1"
              value={form.maxMembers}
              onChange={(event) =>
                updateForm(
                  "maxMembers",
                  event.target.value
                )
              }
              required
            />
          </div>

          {/* DESCRIPTION */}

          <div className="form-group">
            <label htmlFor="group-description">
              รายละเอียดเพิ่มเติม
            </label>

            <textarea
              id="group-description"
              value={form.description}
              onChange={(event) =>
                updateForm(
                  "description",
                  event.target.value
                )
              }
              placeholder="อธิบายรายละเอียดหรือสิ่งที่ควรเตรียมมา..."
              rows={5}
              maxLength={1000}
            />
          </div>

          {/* SUBMIT */}

          <div className="form-actions">
            <button
              type="submit"
              className="primary-btn"
              disabled={saving}
            >
              {saving ? "กำลังสร้างกลุ่ม..." : "สร้างกลุ่มติว →"}
            </button>
          </div>

          {/* NOTIFICATION */}

          {notice && (
            <p className="form-notice form-notice-error" role="alert">
              {notice}
            </p>
          )}

        </form>

      </div>
    </main>
  );
}