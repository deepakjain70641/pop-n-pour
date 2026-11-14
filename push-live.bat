@echo off
cd /d "%~dp0"
echo Saving changes to GitHub...
git add -A || goto :fail
git commit -m "v4: security fixes, refunds, audit log, PDF bill, upsell, sugar/ice, ratings, photos"
git push || goto :fail
echo DONE - Netlify is now building the new site (1-2 minutes).
pause
exit /b
:fail
echo Something failed - send Claude a screenshot of this window.
pause
