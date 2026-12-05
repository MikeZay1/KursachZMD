pipeline {
    agent { label 'docker-linux' }
    options {
        disableConcurrentBuilds()
        timeout(time: 15, unit: 'MINUTES')
    }
    environment {
        COMPOSE_PROJECT_NAME = 'sklad-potok-ci'
        APP_PORT = '18080'
    }
    stages {
        stage('Validate') {
            steps {
                sh 'docker compose config --quiet'
            }
        }
        stage('Build and deploy demo') {
            steps {
                sh 'docker compose up --build --wait --wait-timeout 120 -d'
            }
        }
        stage('Integration tests') {
            steps {
                sh 'docker compose exec -T -e BASE_URL=http://127.0.0.1:3000 gateway npm test'
            }
        }
    }
    post {
        always {
            sh 'docker compose down -v'
        }
    }
}
