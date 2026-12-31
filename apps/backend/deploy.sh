#!/bin/bash
set -e

# Configuration
SERVER_IP="${DEPLOY_HOST:-server.bhojantech.lfvs.in}"
USER="ec2-user"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
if [ -n "$DEPLOY_PEM" ]; then
  PEM_KEY="$DEPLOY_PEM"
elif [ -f "$SCRIPT_DIR/Restaurat OS.pem" ]; then
  PEM_KEY="$SCRIPT_DIR/Restaurat OS.pem"
elif [ -f "$SCRIPT_DIR/RestroOS.pem" ]; then
  PEM_KEY="$SCRIPT_DIR/RestroOS.pem"
elif [ -f "$HOME/Downloads/Restaurat OS.pem" ]; then
  PEM_KEY="$HOME/Downloads/Restaurat OS.pem"
elif [ -f "/Users/thebaburhussain/Downloads/Restaurat OS.pem" ]; then
  PEM_KEY="/Users/thebaburhussain/Downloads/Restaurat OS.pem"
else
  PEM_KEY="$HOME/Downloads/Restaurat OS.pem"
fi
REMOTE_DIR="~/restaurant-app-deployment"

echo "====================================="
echo "🚀 Starting Deployment Process..."
echo "====================================="

if [ ! -f "$PEM_KEY" ]; then
  echo "❌ PEM key not found at: $PEM_KEY"
  exit 1
fi

# Ensure the .pem file has correct permissions
chmod 400 "$PEM_KEY" 2>/dev/null || true

# Navigate to the root directory of the monorepo to sync the required files
cd "$SCRIPT_DIR/../.."

echo "📦 Syncing code to EC2 ($SERVER_IP)..."
# We only exclude large unused folders and sync the required monorepo packages.
# We include apps/backend, packages, root configs, and never overwrite server .env files.
rsync -avz --exclude 'node_modules' \
           --exclude '.git' \
           --exclude 'apps/web' \
           --exclude 'apps/mobile-rn' \
           --exclude 'apps/customer-web' \
           --exclude 'dist' \
           --exclude '.turbo' \
           --exclude '.env' \
           --exclude 'apps/backend/.env' \
           -e "ssh -i \"$PEM_KEY\" -o StrictHostKeyChecking=accept-new" \
           . "$USER@$SERVER_IP:$REMOTE_DIR/"

echo "🐳 Connecting to server to run Docker deployment..."
ssh -i "$PEM_KEY" -o StrictHostKeyChecking=accept-new "$USER@$SERVER_IP" << 'EOF'
  set -e

  # Go to the deployment directory
  cd ~/restaurant-app-deployment

  # 1. Ensure Docker is installed
  if ! command -v docker &> /dev/null; then
    echo "⚙️  Docker not found. Installing Docker..."
    sudo yum update -y
    sudo yum install -y docker
    sudo systemctl start docker
    sudo systemctl enable docker
    sudo usermod -aG docker $USER
  fi

  # 2. Ensure Docker network exists, and only start local fallback Redis when REDIS_URL is local/unset
  sudo docker network create restaurant-network 2>/dev/null || true

  ENV_REDIS_URL=$(grep -E '^REDIS_URL=' apps/backend/.env 2>/dev/null | head -n1 | cut -d'=' -f2- | tr -d '"' | tr -d "'" || true)
  if [ -z "$ENV_REDIS_URL" ] || echo "$ENV_REDIS_URL" | grep -qE 'localhost|127\.0\.0\.1|redis-server'; then
    echo "🔧 Ensuring local Redis fallback container is running (external REDIS_URL not set)..."
    if ! sudo docker ps | grep -q redis-server; then
      sudo docker rm -f redis-server 2>/dev/null || true
      sudo docker run -d --name redis-server --network restaurant-network --restart unless-stopped -p 6379:6379 redis:alpine
    fi
  else
    echo "🔗 External REDIS_URL detected — skipping local single-node Redis container."
  fi

  # 3. Copy committed production Dockerfile (builds compiled dist/index.js)
  cp apps/backend/Dockerfile Dockerfile

  # 4. Clean up old unused cache / dangling images
  echo "🧹 Clearing old cache to free up space..."
  sudo docker system prune -f

  # 5. Build the new Docker image
  echo "🔨 Building backend Docker image..."
  sudo docker build -t restaurant-backend:candidate .

  # 6. Pre-flight candidate on port 8081 and verify /health before cutting over port 8080
  echo "🩺 Verifying candidate container health before cutover..."
  sudo docker rm -f backend-server-candidate 2>/dev/null || true
  sudo docker run -d \
    --name backend-server-candidate \
    --network restaurant-network \
    -p 8081:8080 \
    --env-file apps/backend/.env \
    restaurant-backend:candidate

  HEALTHY=false
  for i in $(seq 1 30); do
    if curl -fsS http://127.0.0.1:8081/health >/dev/null 2>&1; then
      HEALTHY=true
      break
    fi
    sleep 1
  done

  if [ "$HEALTHY" != "true" ]; then
    echo "❌ Candidate container failed healthcheck; keeping existing backend-server running!"
    sudo docker logs --tail 40 backend-server-candidate || true
    sudo docker rm -f backend-server-candidate || true
    exit 1
  fi

  echo "✅ Candidate healthy — promoting to live port 8080..."
  sudo docker rm -f backend-server-candidate || true
  sudo docker tag restaurant-backend:candidate restaurant-backend:latest

  # 7. Graceful stop (up to 20s drain) and swap on live port 8080
  echo "🛑 Gracefully stopping old container..."
  sudo docker stop -t 20 backend-server 2>/dev/null || true
  sudo docker rm -f backend-server 2>/dev/null || true

  echo "🌟 Starting the new backend container..."
  sudo docker run -d \
    --name backend-server \
    --network restaurant-network \
    --restart unless-stopped \
    -p 8080:8080 \
    --env-file apps/backend/.env \
    restaurant-backend:latest

  sleep 3
  sudo docker ps
  sudo docker logs --tail 25 backend-server

  echo "==========================================================="
  echo "✅ Deployment Successful! Backend running on Port 8080"
  echo "==========================================================="
EOF
