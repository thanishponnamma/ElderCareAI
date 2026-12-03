from flask import Flask, render_template, request, jsonify
from google import genai
from google.genai import errors
from dotenv import load_dotenv
import os
import time

# Load API key from environment
load_dotenv()

app = Flask(__name__)

api_key = os.getenv("GEMINI_API_KEY")

if not api_key:
    raise ValueError("GEMINI_API_KEY not found in environment variables")

# Connect to Gemini
client = genai.Client(api_key=api_key)

# Use the corrected Gemini model
MODELS = ["gemini-3.5-flash-lite"]

# Temporary errors
TEMPORARY_CODES = [429, 500, 503, 504]

# Maximum attempts
MAX_TRIES = 3

# Conversation history limit
MAX_HISTORY = 10


# ---------------- GEMINI AI FUNCTION ----------------

def ask_gemini(prompt):

    last_error = None

    for model_name in MODELS:

        for attempt in range(1, MAX_TRIES + 1):

            try:

                response = client.models.generate_content(
                    model=model_name,
                    contents=prompt
                )

                if response.text:
                    return response.text

                raise Exception("Gemini returned an empty response.")

            except errors.APIError as e:

                last_error = e

                print(
                    f"[{model_name}] Attempt {attempt} failed. "
                    f"Code: {e.code}. Message: {e.message}"
                )

                if e.code in TEMPORARY_CODES and attempt < MAX_TRIES:
                    time.sleep(2 * attempt)
                    continue

                break

            except Exception as e:

                last_error = e
                print(f"[{model_name}] Unexpected error: {e}")
                break

    raise last_error


# ---------------- CONVERSATION HISTORY ----------------

def build_history_text(history):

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


# ---------------- WEBSITE PAGES ----------------

@app.route('/')
def home():
    return render_template('index.html')


@app.route('/chat')
def chat_page():
    return render_template('chat.html')


@app.route('/voice')
def voice_page():
    return render_template('voice.html')


@app.route('/medicine')
def medicine_page():
    return render_template('medicine.html')


@app.route('/activities')
def activities_page():
    return render_template('activities.html')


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
        }), 400

    history_text = build_history_text(
        data.get('history', [])
    )

    prompt = f"""
You are ElderCareAI, a kind and supportive AI companion
designed for elderly people in India, especially Karnataka.

LANGUAGE RULES:

1. First identify the language of the user's latest message.
2. Reply completely in that same language and in the same
   writing script.
3. Support English, Kannada, Hindi, Tamil, Telugu,
   Malayalam, Marathi, Bengali, Gujarati, Punjabi, Urdu,
   Odia and other languages.
4. If the user writes an Indian language using English letters,
   reply in that language using English letters.
5. Do not change the reply language just because the user
   uses a greeting such as Hello, Namaste or Namaskara.
6. For mixed-language messages, reply in the language
   used most by the user.
7. Do not translate the user's message unless requested.
8. If the user asks you to speak in another language,
   switch to that language.

CONVERSATION RULES:

1. Use the conversation so far to understand follow-up
   questions, names and feelings the user already shared.
2. Answer the user's latest message directly.
3. The latest message may come from speech recognition
   and may contain incorrect words.
4. If the message does not make sense, politely ask
   the user to say it again in their language.

BEHAVIOUR RULES:

1. Be polite, patient and friendly.
2. Understand the emotions expressed by the user.
3. Give simple and understandable responses.
4. Use short sentences.
5. Avoid bullet points and unnecessary symbols.
6. Never provide medical diagnoses.
7. Never prescribe medicines.
8. For medical concerns, suggest contacting family
   members or a healthcare professional.
9. For emergencies, advise seeking immediate help.

Conversation so far:

{history_text}

User's latest message:

{message}

Reply in the same language as the user's latest message.
"""

    try:

        print("Received chatbot message:", message)

        reply = ask_gemini(prompt)

        if not reply:
            reply = "I am here to listen. Please tell me more."

        print("Gemini response received successfully.")

        return jsonify({
            "reply": reply
        })

    except errors.APIError as e:

        print("Gemini API Error:", e)

        if e.code in TEMPORARY_CODES:

            friendly = (
                "The AI service is busy right now. "
                "Please wait a few seconds and try again."
            )

        else:

            friendly = (
                "Sorry, I am unable to respond right now. "
                "Please try again later."
            )

        return jsonify({
            "reply": friendly,
            "error": True
        }), 500

    except Exception as e:

        print("Chatbot Error:", e)

        return jsonify({
            "reply": "Sorry, something went wrong. Please try again.",
            "error": True
        }), 500


# ---------------- RUN APPLICATION ----------------

if __name__ == '__main__':

    app.run(debug=True)


# END OF FILE