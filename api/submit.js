"use strict";

/**
 * Same-origin lead submission endpoint.
 * The browser posts to /api/submit and never navigates to FormSubmit.
 * FormSubmit is contacted server-to-server only.
 */
const FORM_SUBMIT_AJAX_URL =
  "https://formsubmit.co/ajax/dd9b1ab4f8a6fbe100cfcf326e6be030";
const THANK_YOU_URL = "/thank-you.html";

function sendJson(res, status, data) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(data));
}

function readBody(req) {
  if (req.body && typeof req.body === "object") return req.body;
  if (typeof req.body === "string") {
    try { return JSON.parse(req.body); } catch (_) {
      return Object.fromEntries(new URLSearchParams(req.body));
    }
  }
  return {};
}

module.exports = async function handler(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return sendJson(res, 405, { success: false, message: "Method not allowed." });
  }

  const body = readBody(req);
  const isAjax = String(req.headers.accept || "").includes("application/json") ||
    String(req.headers["content-type"] || "").includes("application/json");

  // Honeypot: quietly accept automated spam without forwarding it.
  if (String(body._honey || "").trim()) {
    if (isAjax) return sendJson(res, 200, { success: true });
    res.statusCode = 303;
    res.setHeader("Location", THANK_YOU_URL);
    return res.end();
  }

  const firstName = String(body.firstName || "").trim().slice(0, 80);
  const lastName = String(body.lastName || "").trim().slice(0, 80);
  const email = String(body.email || "").trim().slice(0, 254);
  const phone = String(body.phone || "").trim().slice(0, 32);
  const message = String(body.message || "").trim().slice(0, 3000);
  const name = [firstName, lastName].filter(Boolean).join(" ");

  if (!firstName || !lastName || !email || !phone ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return sendJson(res, 400, {
      success: false,
      message: "Please check your name, email address and phone number."
    });
  }

  const payload = {
    name,
    firstName,
    lastName,
    email,
    phone,
    message,
    _replyto: email,
    _subject: "New free consultation request — Digital Pramik",
    _url: "https://consultation.pramikmaharjan.com.np/",
    _captcha: "false"
  };

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);

  try {
    const upstream = await fetch(FORM_SUBMIT_AJAX_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Accept": "application/json"
      },
      body: JSON.stringify(payload),
      signal: controller.signal
    });

    const contentType = upstream.headers.get("content-type") || "";
    const rawResponse = await upstream.text();
    let result = null;
    try {
      result = JSON.parse(rawResponse);
    } catch (_) {
      console.error("FormSubmit returned non-JSON", {
        status: upstream.status,
        contentType,
        responsePreview: rawResponse.slice(0, 240)
      });
    }

    const accepted = upstream.ok && result &&
      (result.success === true || result.success === "true");

    if (!accepted) {
      console.error("FormSubmit rejected lead submission", {
        status: upstream.status,
        contentType,
        success: result && result.success,
        message: result && (result.message || result.error)
      });
      return sendJson(res, 502, {
        success: false,
        message: "The email provider rejected the submission. Please try again shortly."
      });
    }

    if (!isAjax) {
      res.statusCode = 303;
      res.setHeader("Location", THANK_YOU_URL);
      return res.end();
    }

    return sendJson(res, 200, { success: true });
  } catch (error) {
    const timedOut = error && error.name === "AbortError";
    console.error("Lead submission upstream request failed", {
      name: error && error.name,
      message: error && error.message,
      timedOut
    });
    return sendJson(res, timedOut ? 504 : 502, {
      success: false,
      message: timedOut
        ? "The email service is taking too long. Please try again."
        : "We couldn't send your request right now. Please try again."
    });
  } finally {
    clearTimeout(timeout);
  }
};
