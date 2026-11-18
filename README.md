# Backend Info

Here is the basic info for developing code for the backend.

## Authentication
- There are two built in user accounts for development purposes (And can be viewed and changed in import.sql)
- User 1 is username: admin, password: whalesong
- User 2 is username: researcher, password: whalesong
- You can now get user info by calling await getUserDetails() in api.js
  - You can see an example of how it's used in [localhost:8080/](localhost:8080/)
- To logout, go to /logout

## Email Server
- We're using [mail pit](https://mailpit.axllent.org/), a mock email server for testing purposes
  - So any real emails wont be sent to the real world :)
- To set up successfully, you need docker set up in your pc
  - Once set up, click on the docker-compose.yaml file and press the play button in intellij
  - If successful, there will be a tag that says "running"
  - More info [here](https://docs.docker.com/compose/intro/compose-application-model/)
  - To view the mail sent, go to localhost:8025

## Recommended IDE
- Please use [IntellJ IDE](https://www.jetbrains.com/idea/)
- Free student pack here: https://www.jetbrains.com/academy/student-pack/

## Web Server: SpringBoot
- I picked this framework because it is an MVC framework that has REST api stuff built in and other useful dependencies
- If you need to add more dependencies just go to pom.xml, right click and Ctrl/Cmd + N and click on starters
- Springboot Documentation: https://docs.spring.io/spring-boot/reference/using/structuring-your-code.html

## JDBC: H2 In-memory Database
- For the database we are using H2 since it's what works best with SpringBoot
- More info here: https://www.youtube.com/watch?v=Nc9NmS5kEjU

## AI/ML: Python
- All python code must be compiled so that it can run in the server
- More info in python folder readme

## Basic Project Structure

### Main Code (src/main/java/com.whalesong.app)
- Main code is located in 
- WhalesongApplication is the main application for starting the webserver

#### SecurityConfig (/)
- Sets up basic authentication for api
- Fake user login credentials in file
  - It's important that we remove this before going into production

#### Library (/library)

Holds basic code for setting up whalesong libraries, to be implemented in 2nd scenario

### Test code (src/test/java/com.whalesong.app)



## Run the unified UI and ML service

`UI/` is the canonical frontend. Use Java 17 and follow [ml/README.md](ml/README.md)
for the Python environment and existing model artifacts. From the repository root,
start these in separate terminals:

```powershell
& ml/.venv/Scripts/python.exe -m uvicorn whalesong_ml.service:app --host 127.0.0.1 --port 8000 --workers 1
.\mvnw.cmd spring-boot:run
```

Open http://localhost:8080. Select a WAV and click **Analyze Recording**. Its original
audio is uploaded once for analysis; playback remains local and cleaning is optional.
The ML service runs Python directly, unlike the existing cleaner executable mentioned
above. The SecurityConfig notes above describe separate work, not authentication
provided by this branch.

Maven serves `UI/` directly during development. For deployment:

```powershell
.\mvnw.cmd clean package
java -jar target/whalesong-0.0.1-SNAPSHOT.jar
```

The JAR bundles `UI/` and the contracts from `ml/schemas/`; FastAPI still runs
separately. Set `WHALESONG_ML_URL` to change its address. Uploads use `./storage/`
(or `WHALESONG_AUDIO_ROOT`). H2 resets on restart, so reload the browser afterward.

Run frontend tests with `node --test tests/*.test.mjs`, Java tests with
`.\mvnw.cmd test`, and ML tests with `ml/.venv/Scripts/python.exe -m pytest ml/tests -q`.
