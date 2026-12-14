@echo off
cd /d "%~dp0"
echo Saving changes to GitHub...
git add -A || goto :fail
git commit -m "v8: staff choose bestsellers, boba add-ons on cards, fun drink descriptions"
git push || goto :fail
echo DONE - Netlify is now building the new site (1-2 minutes).
pause
exit /b
:fail
echo Something failed - send Claude a screenshot of this window.
pause
