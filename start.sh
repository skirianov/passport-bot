#!/bin/bash

echo "Starting Passport Monitor..."

# Get the directory where this script is located
SCRIPT_DIR="$( cd "$( dirname "${BASH_SOURCE[0]}" )" && pwd )"
BOT_DIR="$SCRIPT_DIR"
EXTENSION_DIR="$SCRIPT_DIR/passport-extension"

# Start bot in background
echo "Starting bot..."
cd "$BOT_DIR" || exit 1
npm start &
BOT_PID=$!

# Wait for bot to start
echo "Waiting for bot to start..."
sleep 5

# Check if Chrome/Chromium is available
if command -v google-chrome &> /dev/null; then
    CHROME_CMD="google-chrome"
elif command -v chromium-browser &> /dev/null; then
    CHROME_CMD="chromium-browser"
elif command -v chromium &> /dev/null; then
    CHROME_CMD="chromium"
else
    echo "Chrome/Chromium not found. Please open Chrome manually and load the extension from:"
    echo "$EXTENSION_DIR"
    echo ""
    echo "Then navigate to: https://toronto.pasport.org.ua/solutions/e-queue"
    echo ""
    echo "Bot PID: $BOT_PID"
    echo "Press Ctrl+C to stop bot."
    wait $BOT_PID
    exit 1
fi

# Open Chrome with extension
echo "Opening Chrome with extension..."
"$CHROME_CMD" --load-extension="$EXTENSION_DIR" \
  "https://toronto.pasport.org.ua/solutions/e-queue" &

echo ""
echo "Bot PID: $BOT_PID"
echo "Done! Check the Chrome tabs and Telegram bot."
echo "Press Ctrl+C to stop bot."
wait $BOT_PID
