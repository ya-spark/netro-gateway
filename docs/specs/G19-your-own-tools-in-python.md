# G19. Your own tools in Python

You write a tool in Python on the pages, test it there, and deploy it so that agents can use it.

- **Repo:** `netro-gateway`, `netrobot`
- **Needs:** G18

## What it does

- A tool is one function called `run`. Its inputs and the text under it become what an agent sees.
- The inputs for a test are filled in with a sample, made from what `run` takes by reading the code, not by running it. It follows the code until the person changes it.
- **Test** runs what is in the editor, and shows what it gave back, what it printed, or the line that went wrong.
- **Deploy** puts what is saved live, as a service of its own, and switches it on in the gateway that it was deployed from. Other gateways can switch it on too. Changes after that are used only when they are deployed too.
- The person says what the tool does, such as only reading, and permissions go by that.

## Not in it

- A cage. The code runs as the person, in a process of its own, with a time limit and without the environment of the program. Only the person can write it.
- Installing Python, or packages for it.
- Keeping passwords for a tool. A password in the code is saved as plain text.

## Done when

- [x] A tool goes from an empty editor to an agent that uses it, without a restart.
- [x] An agent never gets code that was not deployed.
- [x] Code that hangs is stopped, with everything that it started.
