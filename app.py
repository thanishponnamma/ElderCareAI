from flask import Flask, render_template, request, jsonify
from google import genai
from google.genai import errors
from dotenv import load_dotenv
import os
import time

# Load API key from .env file
load_dotenv()

app = Flask(__name__)

api_key = os.getenv("GEMINI_API_KEY")

if not api_key:
    raise ValueError("GEMINI_API_KEY not found in .env file")

# Connect to Gemini
client = genai.Client(api_key=api_key)

# Main model first, backup model second
MODELS = ["gemini-3.1-flash-lite", "gemini-3.5-flash-lite"]

# Errors that are temporary, so trying again can work
TEMPORARY_CODES = [429, 500, 503, 504]

# How many times to try each model
MAX_TRIES = 3

# How many earlier messages the AI can remember
MAX_HISTORY = 10


def ask_gemini(prompt):
    """Ask Gemini. Retry when Google is busy. Use backup model if needed."""
    last_error = None

    for model_name in MODELS:
        for attempt in range(1, MAX_TRIES + 1):
            try:
                response = client.models.generate_content(
                    model=model_name,
                    contents=prompt
                )
                return response.text

            except errors.APIError as e:
                last_error = e
                print(f"[{model_name}] Try {attempt} failed. Code: {e.code}. {e.message}")

                # If the error is temporary, wait and try again
                if e.code in TEMPORARY_CODES and attempt < MAX_TRIES:
                    time.sleep(2 * attempt)
                    continue

                # Otherwise stop trying this model and go to the next one
                break

            except Exception as e:
                last_error = e
                print(f"[{model_name}] Unexpected error: {e}")
                break

    # Everything failed
    raise last_error


def build_history_text(history):
    """Turn the earlier messages into simple text for the AI."""
    if not isinstance(history, list):
        return "(This is the start of the conversation.)"

    lines = []

    for item in history[-MAX_HISTORY:]:
        if not isinstance(item, dict):
            continue

        text = str(item.get("text", "")).strip()[:600]
        if not text:
            continue

        if item.get("role") == "user":
            lines.append("User: " + text)
        else:
            lines.append("ElderCareAI: " + text)

    if not lines:
        return "(This is the start of the conversation.)"

    return "\n".join(lines)


# ---------------- PAGES ----------------

# Home page
@app.route('/')
def home():
    return render_template('index.html')


# Chat page
@app.route('/chat')
def chat_page():
    return render_template('chat.html')


# Voice Assistant page
@app.route('/voice')
def voice_page():
    return render_template('voice.html')


# Medicine Reminder page
@app.route('/medicine')
def medicine_page():
    return render_template('medicine.html')


# Daily Activities page
@app.route('/activities')
def activities_page():
    return render_template('activities.html')


# Emergency Help page
@app.route('/emergency')
def emergency_page():
    return render_template('emergency.html')


# ---------------- AI CHATBOT ----------------

@app.route('/chat', methods=['POST'])
def chatbot():

    data = request.get_json(silent=True) or {}
    message = str(data.get('message', '')).strip()[:1000]

    if not message:
        return jsonify({
            "reply": "Please enter a message."
        })

    history_text = build_history_text(data.get('history', []))

    prompt = f"""
You are ElderCareAI, a kind and supportive AI companion
designed for elderly people in India, especially Karnataka.

LANGUAGE RULES:
1. First identify the language of the user's latest message.
2. Reply completely in that same language and in the same
   writing script. This works for every language, for example
   English, Kannada, Hindi, Tamil, Telugu, Malayalam, Marathi,
   Bengali, Gujarati, Punjabi, Urdu, Odia and others.
3. If the user writes an Indian language using English letters,
   reply in that same language using English letters.
4. Do not change the reply language just because the user
   uses a greeting such as Hello, Namaste or Namaskara.
5. For mixed-language messages, reply in the language
   used most by the user.
6. Do not translate the user's message unless requested.
7. If the user asks you to speak in another language,
   switch to that language.

CONVERSATION RULES:
1. Use the conversation so far to understand follow-up
   questions, names and feelings the user already shared.
2. Answer the user's latest message directly and properly.
3. The latest message may come from speech recognition and
   may contain wrong words. If it does not make sense, do not
   guess and do not talk about unrelated things. Politely ask
   the user to say it again, in the user's language.

BEHAVIOUR RULES:
1. Be polite, patient and friendly.
2. Understand the emotions expressed by the user.
3. Give simple and understandable responses.
4. Use short sentences. Do not use bullet points, stars or
   other symbols, because answers may be read aloud.
5. Never provide medical diagnoses.
6. Never prescribe medicines.
7. For medical concerns, suggest contacting family
   members or a healthcare professional.
8. For emergencies, advise seeking immediate help.

Conversation so far:
{history_text}

User's latest message:
{message}

Reply in the same language as the user's latest message.
"""

    try:
        reply = ask_gemini(prompt)

        if not reply:
            reply = "I am here to listen. Please tell me more."

        return jsonify({"reply": reply})

    except errors.APIError as e:
        print("Gemini Error:", e)

        if e.code in TEMPORARY_CODES:
            friendly = ("The AI service is very busy right now. "
                        "Please wait a few seconds and send your message again.")
        else:
            friendly = "Sorry, I am unable to respond right now. Please try again."

        return jsonify({"reply": friendly, "error": True})

    except Exception as e:
        print("Gemini Error:", e)
        return jsonify({
            "reply": "Sorry, something went wrong. Please try again.",
            "error": True
        })


# Run application
if __name__ == '__main__':
    app.run(debug=True)

# END OF FILE