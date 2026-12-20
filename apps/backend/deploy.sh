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

  # 2. Ensure Docker network and Redis are running
  sudo docker network create restaurant-network 2>/dev/null || true

  echo "🔧 Ensuring Redis is running..."
  if ! sudo docker ps | grep -q redis-server; then
    sudo docker rm -f redis-server 2>/dev/null || true
    sudo docker run -d --name redis-server --network restaurant-network --restart unless-stopped -p 6379:6379 redis:alpine
  fi

  # 3. Copy committed production Dockerfile (builds compiled dist/index.js)
  cp apps/backend/Dockerfile Dockerfile

  # 4. Clean up old unused cache / dangling images
  echo "🧹 Clearing old cache to free up space..."
  sudo docker system prune -f

  # 5. Build the new Docker image
  echo "🔨 Building backend Docker image..."
  sudo docker build -t restaurant-backend .

  # 6. Stop and remove the old container
  echo "🛑 Stopping old container..."
  sudo docker rm -f backend-server || true

  echo "🌟 Starting the new backend container..."
  # We run passing the apps/backend/.env file so credentials securely go into docker
  sudo docker run -d \
    --name backend-server \
    --network restaurant-network \
    --restart unless-stopped \
    -p 8080:8080 \
    --env-file apps/backend/.env \
    restaurant-backend

  sleep 5
  sudo docker ps
  sudo docker logs --tail 25 backend-server

  echo "==========================================================="
  echo "✅ Deployment Successful! Backend running on Port 8080"
  echo "==========================================================="
EOF
