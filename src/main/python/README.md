Steps to compile python code

1. Make sure the current working directory in the terminal is at this folder
2. Create a virtual environment `python3 -m venv venv/`
2. Enter python's virtual environment More info here: https://docs.python.org/3/library/venv.html
3. `pip3 install -r requirements.txt`
5. Build the program using pyinstaller python_file.py

I have my suspicions that if your're on windows, that it will append .exe and that will probably break the AudioCleaner code in java.
Not sure though.